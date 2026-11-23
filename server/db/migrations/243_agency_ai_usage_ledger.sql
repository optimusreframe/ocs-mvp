BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_ai_usage_transition') THEN
    CREATE ROLE ocs_ai_usage_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
  END IF;
END
$$;

ALTER ROLE ocs_ai_usage_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_ai_usage_transition;
GRANT SELECT (agency_id,settings) ON agency_ai_policies TO ocs_ai_usage_transition;
GRANT SELECT (agency_id,db_role,worker_actor_id,status) ON policy_extraction_worker_identities TO ocs_ai_usage_transition;
GRANT UPDATE (status) ON policy_extraction_worker_identities TO ocs_ai_usage_transition;
GRANT SELECT (id,status) ON agencies TO ocs_ai_usage_transition;
GRANT EXECUTE ON FUNCTION app_current_agency() TO ocs_ai_usage_transition;

CREATE TABLE agency_ai_usage_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id),
  request_digest bytea NOT NULL CHECK (octet_length(request_digest)=32),
  worker_actor_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('openai','anthropic')),
  model text NOT NULL CHECK (model IN ('demo-fast','demo-balanced','demo-advanced')),
  rate_card_version text NOT NULL CHECK (rate_card_version ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$'),
  pricing_snapshot jsonb NOT NULL CHECK (jsonb_typeof(pricing_snapshot)='object' AND octet_length(pricing_snapshot::text)<=2048),
  usage_month date NOT NULL CHECK (extract(day FROM usage_month)=1),
  reserved_cost_micros bigint NOT NULL CHECK (reserved_cost_micros BETWEEN 1 AND 5000000000),
  actual_cost_micros bigint CHECK (actual_cost_micros BETWEEN 0 AND 5000000000),
  input_tokens bigint CHECK (input_tokens BETWEEN 0 AND 1000000000),
  cached_input_tokens bigint CHECK (cached_input_tokens BETWEEN 0 AND 1000000000),
  cache_write_tokens bigint CHECK (cache_write_tokens BETWEEN 0 AND 1000000000),
  output_tokens bigint CHECK (output_tokens BETWEEN 0 AND 1000000000),
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','settled','released')),
  release_reason text CHECK (release_reason IN ('worker_interrupted','provider_unavailable','source_changed','permission_changed','policy_disabled')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  settled_at timestamptz,
  released_at timestamptz,
  UNIQUE (agency_id,id),
  UNIQUE (agency_id,request_digest),
  CHECK (
    (status='reserved' AND actual_cost_micros IS NULL AND input_tokens IS NULL AND cached_input_tokens IS NULL
      AND cache_write_tokens IS NULL AND output_tokens IS NULL AND release_reason IS NULL AND settled_at IS NULL AND released_at IS NULL)
    OR (status='settled' AND actual_cost_micros IS NOT NULL AND input_tokens IS NOT NULL AND cached_input_tokens IS NOT NULL
      AND cache_write_tokens IS NOT NULL AND output_tokens IS NOT NULL AND release_reason IS NULL AND settled_at IS NOT NULL AND released_at IS NULL)
    OR (status='released' AND actual_cost_micros IS NULL AND input_tokens IS NULL AND cached_input_tokens IS NULL
      AND cache_write_tokens IS NULL AND output_tokens IS NULL AND release_reason IS NOT NULL AND settled_at IS NULL AND released_at IS NOT NULL)
  )
);

CREATE INDEX agency_ai_usage_reservations_budget_idx
  ON agency_ai_usage_reservations(agency_id,usage_month,status);

CREATE TABLE agency_ai_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('reserved','settled','released')),
  cost_micros bigint NOT NULL CHECK (cost_micros BETWEEN 0 AND 5000000000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (agency_id,reservation_id) REFERENCES agency_ai_usage_reservations(agency_id,id),
  UNIQUE (reservation_id,event_type)
);
CREATE INDEX agency_ai_usage_events_tenant_time_idx ON agency_ai_usage_events(agency_id,created_at DESC,id DESC);

ALTER TABLE agency_ai_usage_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_ai_usage_reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_ai_usage_reservations
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
ALTER TABLE agency_ai_usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_ai_usage_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_ai_usage_events
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());

GRANT SELECT ON agency_ai_usage_reservations,agency_ai_usage_events TO ocs_app;
GRANT SELECT,INSERT ON agency_ai_usage_reservations TO ocs_ai_usage_transition;
GRANT SELECT,INSERT ON agency_ai_usage_events TO ocs_ai_usage_transition;
GRANT UPDATE (actual_cost_micros,input_tokens,cached_input_tokens,cache_write_tokens,output_tokens,status,release_reason,settled_at,released_at)
  ON agency_ai_usage_reservations TO ocs_ai_usage_transition;
CREATE FUNCTION app_reserve_ai_usage(p_agency_id uuid,p_request_digest bytea,p_provider text,p_model text,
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
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_request_digest IS NULL OR octet_length(p_request_digest)<>32
    OR p_provider NOT IN ('openai','anthropic') OR p_model NOT IN ('demo-fast','demo-balanced','demo-advanced')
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
  IF NOT FOUND OR policy_settings->>'provider' IS DISTINCT FROM p_provider
    OR policy_settings->>'model' IS DISTINCT FROM p_model THEN
    RAISE EXCEPTION 'AI usage policy does not authorize this provider and model' USING ERRCODE='42501';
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

CREATE FUNCTION app_settle_ai_usage(p_agency_id uuid,p_reservation_id uuid,p_input_tokens bigint,p_cached_input_tokens bigint,
  p_cache_write_tokens bigint,p_output_tokens bigint)
RETURNS TABLE(reservation_id uuid,status text,actual_cost_micros bigint,overrun_micros bigint,duplicate boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  worker record;
  reservation public.agency_ai_usage_reservations%ROWTYPE;
  computed_cost bigint;
  rate jsonb;
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency() OR p_reservation_id IS NULL
    OR p_input_tokens NOT BETWEEN 0 AND 1000000000 OR p_cached_input_tokens NOT BETWEEN 0 AND 1000000000
    OR p_cache_write_tokens NOT BETWEEN 0 AND 1000000000 OR p_output_tokens NOT BETWEEN 0 AND 1000000000 THEN
    RAISE EXCEPTION 'AI usage settlement input is invalid or unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.agency_id,identity.worker_actor_id INTO worker FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'AI usage worker identity is not active' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text,243));
  PERFORM 1 FROM public.agency_ai_policies policy WHERE policy.agency_id=p_agency_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI usage policy no longer exists' USING ERRCODE='42501'; END IF;
  SELECT usage.* INTO reservation FROM public.agency_ai_usage_reservations usage
  WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id FOR UPDATE;
  IF NOT FOUND OR reservation.worker_actor_id<>worker.worker_actor_id THEN
    RAISE EXCEPTION 'AI usage reservation is unavailable' USING ERRCODE='42501';
  END IF;
  IF reservation.status='settled' THEN
    IF reservation.input_tokens<>p_input_tokens OR reservation.cached_input_tokens<>p_cached_input_tokens
      OR reservation.cache_write_tokens<>p_cache_write_tokens OR reservation.output_tokens<>p_output_tokens THEN
      RAISE EXCEPTION 'AI usage settlement replay differs from the recorded result' USING ERRCODE='22023';
    END IF;
    RETURN QUERY SELECT reservation.id,reservation.status,reservation.actual_cost_micros,
      GREATEST(0,reservation.actual_cost_micros-reservation.reserved_cost_micros),true;
    RETURN;
  END IF;
  IF reservation.status<>'reserved' THEN RAISE EXCEPTION 'AI usage reservation cannot be settled' USING ERRCODE='22023'; END IF;
  rate := reservation.pricing_snapshot->'ratesPerMillionMicros';
  computed_cost := ceil((p_input_tokens::numeric*(rate->>'input')::numeric
    +p_cached_input_tokens::numeric*(rate->>'cachedInput')::numeric
    +p_cache_write_tokens::numeric*(rate->>'cacheWrite')::numeric
    +p_output_tokens::numeric*(rate->>'output')::numeric)/1000000)::bigint;
  IF computed_cost>5000000000 THEN RAISE EXCEPTION 'AI usage settlement exceeds the supported amount' USING ERRCODE='22023'; END IF;
  UPDATE public.agency_ai_usage_reservations usage SET status='settled',actual_cost_micros=computed_cost,
    input_tokens=p_input_tokens,cached_input_tokens=p_cached_input_tokens,cache_write_tokens=p_cache_write_tokens,
    output_tokens=p_output_tokens,settled_at=clock_timestamp()
  WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id;
  INSERT INTO public.agency_ai_usage_events(agency_id,reservation_id,event_type,cost_micros)
  VALUES(p_agency_id,p_reservation_id,'settled',computed_cost);
  RETURN QUERY SELECT p_reservation_id,'settled'::text,computed_cost,GREATEST(0,computed_cost-reservation.reserved_cost_micros),false;
END
$$;

CREATE FUNCTION app_release_ai_usage(p_agency_id uuid,p_reservation_id uuid,p_reason text)
RETURNS TABLE(reservation_id uuid,status text,duplicate boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  worker record;
  reservation public.agency_ai_usage_reservations%ROWTYPE;
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency() OR p_reservation_id IS NULL
    OR p_reason NOT IN ('worker_interrupted','provider_unavailable','source_changed','permission_changed','policy_disabled') THEN
    RAISE EXCEPTION 'AI usage release input is invalid or unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.agency_id,identity.worker_actor_id INTO worker FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'AI usage worker identity is not active' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text,243));
  PERFORM 1 FROM public.agency_ai_policies policy WHERE policy.agency_id=p_agency_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI usage policy no longer exists' USING ERRCODE='42501'; END IF;
  SELECT usage.* INTO reservation FROM public.agency_ai_usage_reservations usage
  WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id FOR UPDATE;
  IF NOT FOUND OR reservation.worker_actor_id<>worker.worker_actor_id THEN
    RAISE EXCEPTION 'AI usage reservation is unavailable' USING ERRCODE='42501';
  END IF;
  IF reservation.status='released' AND reservation.release_reason=p_reason THEN
    RETURN QUERY SELECT reservation.id,reservation.status,true; RETURN;
  END IF;
  IF reservation.status<>'reserved' THEN RAISE EXCEPTION 'AI usage reservation cannot be released' USING ERRCODE='22023'; END IF;
  UPDATE public.agency_ai_usage_reservations usage SET status='released',release_reason=p_reason,released_at=clock_timestamp()
  WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id;
  INSERT INTO public.agency_ai_usage_events(agency_id,reservation_id,event_type,cost_micros)
  VALUES(p_agency_id,p_reservation_id,'released',0);
  RETURN QUERY SELECT p_reservation_id,'released'::text,false;
END
$$;

ALTER FUNCTION app_reserve_ai_usage(uuid,bytea,text,text,text,jsonb,bigint) OWNER TO ocs_ai_usage_transition;
ALTER FUNCTION app_settle_ai_usage(uuid,uuid,bigint,bigint,bigint,bigint) OWNER TO ocs_ai_usage_transition;
ALTER FUNCTION app_release_ai_usage(uuid,uuid,text) OWNER TO ocs_ai_usage_transition;
REVOKE ALL ON FUNCTION app_reserve_ai_usage(uuid,bytea,text,text,text,jsonb,bigint) FROM PUBLIC,ocs_app;
REVOKE ALL ON FUNCTION app_settle_ai_usage(uuid,uuid,bigint,bigint,bigint,bigint) FROM PUBLIC,ocs_app;
REVOKE ALL ON FUNCTION app_release_ai_usage(uuid,uuid,text) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION app_reserve_ai_usage(uuid,bytea,text,text,text,jsonb,bigint) TO ocs_policy_worker;
GRANT EXECUTE ON FUNCTION app_settle_ai_usage(uuid,uuid,bigint,bigint,bigint,bigint) TO ocs_policy_worker;
GRANT EXECUTE ON FUNCTION app_release_ai_usage(uuid,uuid,text) TO ocs_policy_worker;

COMMENT ON TABLE agency_ai_usage_reservations IS
  'Tenant-scoped internal AI cost reservations and settled synthetic/provider usage; no prompts, outputs, documents, or customer content are stored.';
COMMENT ON TABLE agency_ai_usage_events IS 'Append-only cost ledger events for reservations, settlement, and release.';
COMMENT ON ROLE ocs_ai_usage_transition IS 'No-login SECURITY DEFINER owner for tenant-checked AI usage ledger transitions.';

COMMIT;
