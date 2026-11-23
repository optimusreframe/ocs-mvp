BEGIN;

ALTER TABLE agency_ai_usage_reservations DROP CONSTRAINT agency_ai_usage_reservations_model_check;
ALTER TABLE agency_ai_usage_reservations ADD CONSTRAINT agency_ai_usage_reservations_model_check
  CHECK (model IN ('demo-fast','demo-balanced','demo-advanced','claude-haiku-5-5','claude-sonnet-5-5'));

-- SQL accepts only the exact reviewed source snapshot in the deployed domain catalog.
-- A source-price change requires a matching application catalog release and a new migration.
CREATE FUNCTION app_ai_usage_approved_model_binding_valid(p_settings jsonb,p_provider text,p_model text,
  p_rate_card_version text,p_pricing_snapshot jsonb,p_reserved_cost_micros bigint)
RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE
  approval jsonb;
  expected_rates jsonb;
  expected_source_date text:='2026-11-04';
  expected_rate_card text;
  max_input bigint:=100000;
  max_output bigint:=4096;
  expected_max_cost bigint;
  budget_micros bigint;
BEGIN
  IF p_provider IS DISTINCT FROM 'anthropic' OR p_pricing_snapshot IS NULL
    OR p_model NOT IN ('claude-haiku-5-5','claude-sonnet-5-5') THEN RETURN false; END IF;

  IF p_model='claude-haiku-5-5' THEN
    expected_rate_card:='anthropic-claude-haiku-5-5-2026-11-04';
    expected_rates:=jsonb_build_object('input',100000,'cachedInput',10000,'cacheWrite',200000,'output',500000);
  ELSE
    expected_rate_card:='anthropic-claude-sonnet-5-5-2026-11-04';
    expected_rates:=jsonb_build_object('input',2000000,'cachedInput',100000,'cacheWrite',4000000,'output',10000000);
  END IF;
  expected_max_cost:=ceil((greatest(100000,10000,200000,4000000)::numeric*max_input
    + (CASE WHEN p_model='claude-haiku-5-5' THEN 500000 ELSE 10000000 END)::numeric*max_output)/1000000)::bigint;
  IF p_model='claude-haiku-5-5' THEN
    expected_max_cost:=ceil((200000::numeric*max_input+500000::numeric*max_output)/1000000)::bigint;
  END IF;

  approval:=p_settings->'modelApproval';
  IF jsonb_typeof(p_settings->'monthlyBudget') IS DISTINCT FROM 'number'
    OR (p_settings->>'monthlyBudget') !~ '^(0|[1-9][0-9]{0,3}|5000)$'
    OR (p_settings->>'monthlyBudget')::integer>5000 THEN RETURN false; END IF;
  budget_micros:=(p_settings->>'monthlyBudget')::bigint*1000000;

  RETURN COALESCE(p_settings->>'provider'='anthropic'
    AND jsonb_typeof(approval)='object'
    AND approval->>'status'='approved'
    AND approval->>'provider'=p_provider
    AND approval->>'model'=p_model
    AND approval->>'rateCardVersion'=expected_rate_card
    AND approval->>'sourceCheckedAt'=expected_source_date
    AND current_date BETWEEN expected_source_date::date AND expected_source_date::date+30
    AND approval->>'currency'='USD'
    AND approval->'ratesPerMillionMicros'=expected_rates
    AND approval->>'maxInputTokens'=max_input::text
    AND approval->>'maxOutputTokens'=max_output::text
    AND approval->>'maxRequestCostMicros'=expected_max_cost::text
    AND approval->>'proposedBy' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND approval->>'decidedBy' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND approval->>'decidedAt' ~ '^\d{4}-\d{2}-\d{2}T'
    AND p_rate_card_version=expected_rate_card
    AND p_pricing_snapshot=jsonb_build_object('provider',p_provider,'model',p_model,
      'rateCardVersion',expected_rate_card,'sourceCheckedAt',expected_source_date,'currency','USD',
      'ratesPerMillionMicros',expected_rates,'maxInputTokens',max_input,'maxOutputTokens',max_output,
      'maxRequestCostMicros',expected_max_cost)
    AND p_reserved_cost_micros>=expected_max_cost
    AND budget_micros>=expected_max_cost,false);
END
$$;

REVOKE ALL ON FUNCTION app_ai_usage_approved_model_binding_valid(jsonb,text,text,text,jsonb,bigint) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION app_ai_usage_approved_model_binding_valid(jsonb,text,text,text,jsonb,bigint) TO ocs_ai_usage_transition;

CREATE OR REPLACE FUNCTION app_reserve_ai_usage(p_agency_id uuid,p_request_digest bytea,p_provider text,p_model text,
  p_rate_card_version text,p_pricing_snapshot jsonb,p_reserved_cost_micros bigint)
RETURNS TABLE(reservation_id uuid,status text,allowed boolean,reason text,duplicate boolean,
  reserved_cost_micros bigint,committed_micros bigint,remaining_micros bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  worker record;
  policy_settings jsonb;
  existing public.agency_ai_usage_reservations%ROWTYPE;
  month_start date := date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date;
  budget_micros bigint;
  committed bigint;
  pricing_rates jsonb;
  demo_model boolean;
BEGIN
  demo_model:=p_model IN ('demo-fast','demo-balanced','demo-advanced');
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_request_digest IS NULL OR octet_length(p_request_digest)<>32
    OR p_provider NOT IN ('openai','anthropic')
    OR p_model NOT IN ('demo-fast','demo-balanced','demo-advanced','claude-haiku-5-5','claude-sonnet-5-5')
    OR p_rate_card_version IS NULL OR p_rate_card_version !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$'
    OR p_reserved_cost_micros IS NULL OR p_reserved_cost_micros NOT BETWEEN 1 AND 5000000000
    OR p_pricing_snapshot IS NULL OR jsonb_typeof(p_pricing_snapshot)<>'object'
    OR octet_length(p_pricing_snapshot::text)>2048 THEN
    RAISE EXCEPTION 'AI usage reservation input is invalid or unauthorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'AI usage worker identity is not active' USING ERRCODE='42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text,243));
  SELECT policy.settings INTO policy_settings FROM public.agency_ai_policies policy
  WHERE policy.agency_id=p_agency_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI usage policy does not authorize this provider and model' USING ERRCODE='42501'; END IF;
  IF demo_model THEN
    IF policy_settings->>'provider' IS DISTINCT FROM p_provider OR policy_settings->>'model' IS DISTINCT FROM p_model THEN
      RAISE EXCEPTION 'AI usage policy does not authorize this provider and model' USING ERRCODE='42501';
    END IF;
  ELSIF NOT public.app_ai_usage_approved_model_binding_valid(policy_settings,p_provider,p_model,p_rate_card_version,
      p_pricing_snapshot,p_reserved_cost_micros) THEN
    RAISE EXCEPTION 'AI model approval or pricing binding is not current' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(policy_settings->'monthlyBudget') IS DISTINCT FROM 'number'
    OR (policy_settings->>'monthlyBudget') !~ '^(0|[1-9][0-9]{0,3}|5000)$'
    OR (policy_settings->>'monthlyBudget')::integer>5000 THEN
    RAISE EXCEPTION 'AI usage policy budget is invalid' USING ERRCODE='22023';
  END IF;
  budget_micros := (policy_settings->>'monthlyBudget')::bigint*1000000;
  pricing_rates := p_pricing_snapshot->'ratesPerMillionMicros';
  IF p_pricing_snapshot->>'provider' IS DISTINCT FROM p_provider
    OR p_pricing_snapshot->>'model' IS DISTINCT FROM p_model
    OR p_pricing_snapshot->>'rateCardVersion' IS DISTINCT FROM p_rate_card_version
    OR p_pricing_snapshot->>'currency' IS DISTINCT FROM 'USD'
    OR jsonb_typeof(pricing_rates) IS DISTINCT FROM 'object'
    OR (SELECT count(*) FROM jsonb_object_keys(pricing_rates))<>4
    OR EXISTS (SELECT 1 FROM jsonb_each(pricing_rates) rate WHERE rate.key NOT IN ('input','cachedInput','cacheWrite','output')
      OR jsonb_typeof(rate.value)<>'number' OR rate.value::text !~ '^(0|[1-9][0-9]{0,8})$')
    OR NOT (pricing_rates ?& ARRAY['input','cachedInput','cacheWrite','output']) THEN
    RAISE EXCEPTION 'AI pricing snapshot is invalid' USING ERRCODE='22023';
  END IF;

  SELECT reservation.* INTO existing FROM public.agency_ai_usage_reservations reservation
  WHERE reservation.agency_id=p_agency_id AND reservation.request_digest=p_request_digest FOR UPDATE;
  IF FOUND THEN
    IF existing.provider<>p_provider OR existing.model<>p_model OR existing.rate_card_version<>p_rate_card_version
      OR existing.pricing_snapshot<>p_pricing_snapshot OR existing.reserved_cost_micros<>p_reserved_cost_micros
      OR existing.worker_actor_id<>worker.worker_actor_id THEN
      RAISE EXCEPTION 'AI usage idempotency key was reused with different inputs' USING ERRCODE='22023';
    END IF;
    RETURN QUERY SELECT existing.id,existing.status,false,
      CASE existing.status WHEN 'reserved' THEN 'reservation_exists' WHEN 'settled' THEN 'already_settled' ELSE 'already_released' END,
      true,existing.reserved_cost_micros,
      COALESCE((SELECT sum(CASE WHEN r.status='settled' THEN r.actual_cost_micros ELSE r.reserved_cost_micros END)
        FROM public.agency_ai_usage_reservations r WHERE r.agency_id=p_agency_id AND r.usage_month=month_start AND r.status IN ('reserved','settled')),0)::bigint,
      GREATEST(0,budget_micros-COALESCE((SELECT sum(CASE WHEN r.status='settled' THEN r.actual_cost_micros ELSE r.reserved_cost_micros END)
        FROM public.agency_ai_usage_reservations r WHERE r.agency_id=p_agency_id AND r.usage_month=month_start AND r.status IN ('reserved','settled')),0))::bigint;
    RETURN;
  END IF;

  SELECT COALESCE(sum(CASE WHEN reservation.status='settled' THEN reservation.actual_cost_micros ELSE reservation.reserved_cost_micros END),0)::bigint
    INTO committed FROM public.agency_ai_usage_reservations reservation
    WHERE reservation.agency_id=p_agency_id AND reservation.usage_month=month_start AND reservation.status IN ('reserved','settled');
  IF budget_micros=0 OR committed+p_reserved_cost_micros>budget_micros THEN
    RETURN QUERY SELECT NULL::uuid,'denied'::text,false,'budget_exceeded'::text,false,p_reserved_cost_micros,
      committed,GREATEST(0,budget_micros-committed);
    RETURN;
  END IF;

  INSERT INTO public.agency_ai_usage_reservations(agency_id,request_digest,worker_actor_id,provider,model,rate_card_version,
    pricing_snapshot,usage_month,reserved_cost_micros)
  VALUES(p_agency_id,p_request_digest,worker.worker_actor_id,p_provider,p_model,p_rate_card_version,p_pricing_snapshot,month_start,p_reserved_cost_micros)
  RETURNING id INTO reservation_id;
  INSERT INTO public.agency_ai_usage_events(agency_id,reservation_id,event_type,cost_micros)
  VALUES(p_agency_id,reservation_id,'reserved',p_reserved_cost_micros);
  RETURN QUERY SELECT reservation_id,'reserved'::text,true,NULL::text,false,p_reserved_cost_micros,
    committed+p_reserved_cost_micros,GREATEST(0,budget_micros-committed-p_reserved_cost_micros);
END
$$;

CREATE OR REPLACE FUNCTION app_mark_policy_extraction_ai_usage_started(p_agency_id uuid,p_job_id uuid,p_attempt integer,
  p_lease_token uuid,p_reservation_id uuid)
RETURNS TABLE(reservation_id uuid,provider_started_at timestamptz,duplicate boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  worker record;
  job record;
  reservation public.agency_ai_usage_reservations%ROWTYPE;
  policy_settings jsonb;
  started timestamptz;
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency() OR p_job_id IS NULL
    OR p_attempt IS NULL OR p_attempt NOT BETWEEN 1 AND 10 OR p_lease_token IS NULL OR p_reservation_id IS NULL THEN
    RAISE EXCEPTION 'policy extraction usage start is invalid or unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.agency_id,identity.worker_actor_id INTO worker FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'policy extraction worker identity is not active' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text,243));
  SELECT extraction.status,extraction.attempts,extraction.lease_actor_id,extraction.lease_token,extraction.lease_expires_at
    INTO job FROM public.policy_extraction_jobs extraction WHERE extraction.agency_id=p_agency_id AND extraction.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR job.status<>'processing' OR job.attempts<>p_attempt OR job.lease_actor_id<>worker.worker_actor_id
    OR job.lease_token<>p_lease_token OR job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'policy extraction lease is no longer current' USING ERRCODE='42501';
  END IF;
  SELECT usage.* INTO reservation FROM public.agency_ai_usage_reservations usage
    WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id FOR UPDATE;
  IF NOT FOUND OR reservation.worker_actor_id<>worker.worker_actor_id OR reservation.status<>'reserved'
    OR reservation.policy_extraction_job_id<>p_job_id OR reservation.policy_extraction_attempt<>p_attempt THEN
    RAISE EXCEPTION 'AI usage reservation does not match the active extraction lease' USING ERRCODE='42501';
  END IF;
  IF job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'policy extraction lease expired before provider start' USING ERRCODE='42501';
  END IF;
  SELECT policy.settings INTO policy_settings FROM public.agency_ai_policies policy WHERE policy.agency_id=p_agency_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'policy extraction AI policy no longer authorizes provider start' USING ERRCODE='42501'; END IF;
  IF reservation.model IN ('demo-fast','demo-balanced','demo-advanced') THEN
    IF policy_settings->>'provider' IS DISTINCT FROM reservation.provider OR policy_settings->>'model' IS DISTINCT FROM reservation.model THEN
      RAISE EXCEPTION 'policy extraction AI policy no longer authorizes this provider and model' USING ERRCODE='42501';
    END IF;
  ELSIF NOT public.app_ai_usage_approved_model_binding_valid(policy_settings,reservation.provider,reservation.model,
      reservation.rate_card_version,reservation.pricing_snapshot,reservation.reserved_cost_micros) THEN
    RAISE EXCEPTION 'AI model approval or pricing binding is no longer current' USING ERRCODE='42501';
  END IF;
  IF reservation.provider_started_at IS NOT NULL THEN
    RETURN QUERY SELECT reservation.id,reservation.provider_started_at,true; RETURN;
  END IF;
  UPDATE public.agency_ai_usage_reservations usage SET provider_started_at=clock_timestamp()
    WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id RETURNING usage.provider_started_at INTO started;
  INSERT INTO public.agency_ai_usage_events(agency_id,reservation_id,event_type,cost_micros)
    VALUES(p_agency_id,p_reservation_id,'provider_started',reservation.reserved_cost_micros);
  RETURN QUERY SELECT p_reservation_id,started,false;
END
$$;

ALTER FUNCTION app_reserve_ai_usage(uuid,bytea,text,text,text,jsonb,bigint) OWNER TO ocs_ai_usage_transition;
ALTER FUNCTION app_mark_policy_extraction_ai_usage_started(uuid,uuid,integer,uuid,uuid) OWNER TO ocs_ai_usage_transition;
REVOKE ALL ON FUNCTION app_reserve_ai_usage(uuid,bytea,text,text,text,jsonb,bigint) FROM PUBLIC,ocs_app;
REVOKE ALL ON FUNCTION app_mark_policy_extraction_ai_usage_started(uuid,uuid,integer,uuid,uuid) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION app_reserve_ai_usage(uuid,bytea,text,text,text,jsonb,bigint) TO ocs_ai_usage_transition;
GRANT EXECUTE ON FUNCTION app_mark_policy_extraction_ai_usage_started(uuid,uuid,integer,uuid,uuid) TO ocs_policy_worker;

COMMENT ON CONSTRAINT agency_ai_usage_reservations_model_check ON agency_ai_usage_reservations IS
  'Demo aliases are synthetic; commercial model IDs are accepted only with the exact current agency approval binding in the SQL reserve/start gates.';

COMMIT;
