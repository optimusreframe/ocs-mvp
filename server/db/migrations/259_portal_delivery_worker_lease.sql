BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_portal_delivery_worker') THEN
    CREATE ROLE ocs_portal_delivery_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_portal_delivery_transition') THEN
    CREATE ROLE ocs_portal_delivery_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;
ALTER ROLE ocs_portal_delivery_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
ALTER ROLE ocs_portal_delivery_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_portal_delivery_worker,ocs_portal_delivery_transition;

CREATE TABLE portal_delivery_worker_identities (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  db_role name NOT NULL,
  worker_actor_id uuid NOT NULL CHECK(worker_actor_id='00000000-0000-4000-8000-000000000021'),
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,db_role),
  UNIQUE(agency_id,worker_actor_id)
);
ALTER TABLE portal_delivery_worker_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_delivery_worker_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_delivery_worker_identities
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON portal_delivery_worker_identities FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;

CREATE TABLE portal_delivery_outbox_events (
  event_id uuid PRIMARY KEY,
  agency_id uuid NOT NULL,
  intent_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK(event_type IN ('leased','lease_expired_review','accepted','rejected','retry_scheduled','retry_exhausted','attempts_exhausted','ambiguous')),
  prior_status text NOT NULL CHECK(prior_status IN ('queued','retry','processing')),
  next_status text NOT NULL CHECK(next_status IN ('processing','delivered','failed','retry','review_required')),
  attempt integer NOT NULL CHECK(attempt BETWEEN 1 AND 5),
  failure_code text,
  retry_after_seconds integer CHECK(retry_after_seconds IS NULL OR retry_after_seconds BETWEEN 1 AND 3600),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(agency_id,intent_id) REFERENCES portal_delivery_outbox(agency_id,id) ON DELETE RESTRICT,
  CHECK (
    (event_type='leased' AND prior_status IN ('queued','retry') AND next_status='processing' AND failure_code IS NULL AND retry_after_seconds IS NULL)
    OR (event_type='lease_expired_review' AND prior_status='processing' AND next_status='review_required' AND failure_code='provider_ambiguous' AND retry_after_seconds IS NULL)
    OR (event_type='accepted' AND prior_status='processing' AND next_status='delivered' AND failure_code IS NULL AND retry_after_seconds IS NULL)
    OR (event_type='rejected' AND prior_status='processing' AND next_status='failed' AND failure_code='provider_rejected' AND retry_after_seconds IS NULL)
    OR (event_type='retry_scheduled' AND prior_status='processing' AND next_status='retry' AND failure_code='provider_retryable' AND retry_after_seconds IS NOT NULL)
    OR (event_type='retry_exhausted' AND prior_status='processing' AND next_status='failed' AND failure_code='attempts_exhausted' AND retry_after_seconds IS NULL)
    OR (event_type='attempts_exhausted' AND prior_status IN ('queued','retry') AND next_status='failed' AND failure_code='attempts_exhausted' AND retry_after_seconds IS NULL)
    OR (event_type='ambiguous' AND prior_status='processing' AND next_status='review_required' AND failure_code='provider_ambiguous' AND retry_after_seconds IS NULL)
  )
);
ALTER TABLE portal_delivery_outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_delivery_outbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_delivery_outbox_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON portal_delivery_outbox_events FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT (agency_id,db_role,worker_actor_id,status) ON portal_delivery_worker_identities TO ocs_portal_delivery_transition;
GRANT UPDATE (status) ON portal_delivery_worker_identities TO ocs_portal_delivery_transition;
GRANT SELECT (id,status) ON agencies TO ocs_portal_delivery_transition;
GRANT SELECT (agency_id,id,policyholder_id,delivery_mode,status,attempts,available_at,lease_actor_id,lease_token,lease_expires_at,
  kind,channel,encryption_key_id,encryption_nonce,encryption_tag,encrypted_payload,provider_receipt,failure_code,created_at,updated_at)
  ON portal_delivery_outbox TO ocs_portal_delivery_transition;
GRANT UPDATE (status,attempts,available_at,lease_actor_id,lease_token,lease_expires_at,provider_receipt,failure_code,updated_at)
  ON portal_delivery_outbox TO ocs_portal_delivery_transition;
GRANT SELECT (agency_id,id,client_id,status) ON policyholders TO ocs_portal_delivery_transition;
GRANT UPDATE (status) ON policyholders TO ocs_portal_delivery_transition;
GRANT SELECT (agency_id,id,status) ON clients TO ocs_portal_delivery_transition;
GRANT UPDATE (status) ON clients TO ocs_portal_delivery_transition;
GRANT UPDATE (status) ON agencies TO ocs_portal_delivery_transition;
GRANT SELECT (agency_id,event_id,intent_id,event_type,prior_status,next_status,attempt,actor_id)
  ON portal_delivery_outbox_events TO ocs_portal_delivery_transition;
GRANT INSERT (event_id,agency_id,intent_id,actor_id,event_type,prior_status,next_status,attempt,failure_code,retry_after_seconds)
  ON portal_delivery_outbox_events TO ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION app_current_agency() TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reject_portal_delivery_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION 'portal delivery history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_delivery_event_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_events_immutable
  BEFORE UPDATE OR DELETE ON public.portal_delivery_outbox_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_delivery_event_mutation();

CREATE FUNCTION public.require_portal_delivery_transition_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE expected_type text;
BEGIN
  IF NEW.status=OLD.status AND NEW.attempts=OLD.attempts AND NEW.failure_code IS NOT DISTINCT FROM OLD.failure_code
    AND NEW.provider_receipt IS NOT DISTINCT FROM OLD.provider_receipt THEN RETURN NULL; END IF;
  expected_type:=CASE NEW.status
    WHEN 'processing' THEN 'leased'
    WHEN 'delivered' THEN 'accepted'
    WHEN 'retry' THEN 'retry_scheduled'
    WHEN 'failed' THEN CASE WHEN NEW.failure_code='provider_rejected' THEN 'rejected'
      WHEN OLD.status='processing' THEN 'retry_exhausted' ELSE 'attempts_exhausted' END
    WHEN 'review_required' THEN CASE WHEN OLD.status='processing' AND OLD.lease_expires_at<=clock_timestamp()
      THEN 'lease_expired_review' ELSE 'ambiguous' END
  END;
  IF expected_type IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.portal_delivery_outbox_events event
    WHERE event.agency_id=NEW.agency_id AND event.intent_id=NEW.id AND event.event_type=expected_type
      AND event.prior_status=OLD.status AND event.next_status=NEW.status AND event.attempt=NEW.attempts
      AND event.actor_id=NULLIF(current_setting('ocs.actor_id',true),'')::uuid
  ) THEN
    RAISE EXCEPTION 'portal delivery update requires a matching immutable transition event' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
ALTER FUNCTION public.require_portal_delivery_transition_event() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.require_portal_delivery_transition_event() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_outbox_transition_event_required
  AFTER UPDATE ON public.portal_delivery_outbox
  FOR EACH ROW EXECUTE FUNCTION public.require_portal_delivery_transition_event();

CREATE FUNCTION public.app_lease_portal_delivery(p_agency_id uuid,p_lease_seconds integer)
RETURNS TABLE(intent_id uuid,kind text,channel text,encryption_key_id text,encryption_nonce bytea,encryption_tag bytea,
  encrypted_payload bytea,attempt integer,lease_actor_id uuid,lease_token uuid,lease_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker record; candidate record; now_at timestamptz:=clock_timestamp();
BEGIN
  IF (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900
    OR current_setting('ocs.actor_id',true) IS NULL THEN
    RAISE EXCEPTION 'portal delivery lease is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.worker_actor_id INTO worker FROM public.portal_delivery_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'portal delivery worker identity is not active' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.agencies agency WHERE agency.id=p_agency_id AND agency.status='active') THEN RETURN; END IF;

  -- An expired network attempt may already have been accepted externally. Fence it into manual review.
  SELECT outbox.id,outbox.status,outbox.attempts,outbox.lease_expires_at INTO candidate
  FROM public.portal_delivery_outbox outbox
  WHERE outbox.agency_id=p_agency_id AND outbox.delivery_mode='provider' AND outbox.status='processing'
    AND outbox.lease_expires_at<=now_at
  ORDER BY outbox.lease_expires_at,outbox.id FOR UPDATE OF outbox SKIP LOCKED LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.portal_delivery_outbox_events(event_id,agency_id,intent_id,actor_id,event_type,prior_status,next_status,attempt,failure_code)
    VALUES(gen_random_uuid(),p_agency_id,candidate.id,worker.worker_actor_id,'lease_expired_review','processing','review_required',candidate.attempts,'provider_ambiguous');
    UPDATE public.portal_delivery_outbox outbox SET status='review_required',failure_code='provider_ambiguous',
      lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now_at
    WHERE outbox.agency_id=p_agency_id AND outbox.id=candidate.id;
    RETURN;
  END IF;

  SELECT outbox.id,outbox.status,outbox.attempts INTO candidate
  FROM public.portal_delivery_outbox outbox
  WHERE outbox.agency_id=p_agency_id AND outbox.delivery_mode='provider' AND outbox.status IN ('queued','retry')
    AND outbox.available_at<=now_at AND outbox.attempts>=5
  ORDER BY outbox.available_at,outbox.created_at,outbox.id FOR UPDATE OF outbox SKIP LOCKED LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.portal_delivery_outbox_events(event_id,agency_id,intent_id,actor_id,event_type,prior_status,next_status,attempt,failure_code)
    VALUES(gen_random_uuid(),p_agency_id,candidate.id,worker.worker_actor_id,'attempts_exhausted',candidate.status,'failed',candidate.attempts,'attempts_exhausted');
    UPDATE public.portal_delivery_outbox outbox SET status='failed',failure_code='attempts_exhausted',updated_at=now_at
    WHERE outbox.agency_id=p_agency_id AND outbox.id=candidate.id;
    RETURN;
  END IF;

  SELECT outbox.id,outbox.policyholder_id,outbox.kind,outbox.channel,outbox.encryption_key_id,outbox.encryption_nonce,
    outbox.encryption_tag,outbox.encrypted_payload,outbox.status,outbox.attempts
  INTO candidate
  FROM public.portal_delivery_outbox outbox
  JOIN public.policyholders holder ON holder.agency_id=outbox.agency_id AND holder.id=outbox.policyholder_id AND holder.status='active'
  JOIN public.clients client ON client.agency_id=holder.agency_id AND client.id=holder.client_id AND client.status='active'
  JOIN public.agencies agency ON agency.id=outbox.agency_id AND agency.status='active'
  WHERE outbox.agency_id=p_agency_id AND outbox.delivery_mode='provider' AND outbox.status IN ('queued','retry')
    AND outbox.available_at<=now_at AND outbox.attempts<5
  ORDER BY outbox.available_at,outbox.created_at,outbox.id
  FOR SHARE OF agency,holder,client FOR UPDATE OF outbox SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.portal_delivery_outbox_events(event_id,agency_id,intent_id,actor_id,event_type,prior_status,next_status,attempt)
  VALUES(gen_random_uuid(),p_agency_id,candidate.id,worker.worker_actor_id,'leased',candidate.status,'processing',candidate.attempts+1);
  RETURN QUERY UPDATE public.portal_delivery_outbox outbox
  SET status='processing',attempts=outbox.attempts+1,lease_actor_id=worker.worker_actor_id,
    lease_token=gen_random_uuid(),lease_expires_at=now_at+(p_lease_seconds*interval '1 second'),failure_code=NULL,updated_at=now_at
  WHERE outbox.agency_id=p_agency_id AND outbox.id=candidate.id
  RETURNING outbox.id,outbox.kind,outbox.channel,outbox.encryption_key_id,outbox.encryption_nonce,outbox.encryption_tag,
    outbox.encrypted_payload,outbox.attempts,outbox.lease_actor_id,outbox.lease_token,outbox.lease_expires_at;
END $$;

CREATE FUNCTION public.app_finish_portal_delivery(p_agency_id uuid,p_intent_id uuid,p_lease_token uuid,
  p_outcome text,p_provider_receipt text DEFAULT NULL)
RETURNS TABLE(intent_id uuid,status text,attempt integer,failure_code text,available_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker record; item record; next_status text; next_failure text; event_name text; delay_seconds integer; now_at timestamptz:=clock_timestamp();
BEGIN
  IF (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency() OR p_intent_id IS NULL OR p_lease_token IS NULL
    OR p_outcome NOT IN ('accepted','provider_rejected','provider_retryable','provider_ambiguous') THEN
    RAISE EXCEPTION 'portal delivery completion is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.worker_actor_id INTO worker FROM public.portal_delivery_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'portal delivery worker identity is not active' USING ERRCODE='42501';
  END IF;
  SELECT outbox.id,outbox.status,outbox.kind,outbox.channel,outbox.attempts,outbox.lease_actor_id,outbox.lease_token,
    outbox.lease_expires_at,outbox.available_at
  INTO item FROM public.portal_delivery_outbox outbox
  WHERE outbox.agency_id=p_agency_id AND outbox.id=p_intent_id AND outbox.delivery_mode='provider' FOR UPDATE;
  IF NOT FOUND OR item.status<>'processing' OR item.lease_actor_id<>worker.worker_actor_id OR item.lease_token<>p_lease_token
    OR item.lease_expires_at<=now_at THEN
    RAISE EXCEPTION 'portal delivery lease is no longer valid' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.agencies agency WHERE agency.id=p_agency_id AND agency.status='active') THEN
    RAISE EXCEPTION 'portal delivery tenant is not active' USING ERRCODE='42501';
  END IF;
  IF p_outcome='accepted' THEN
    IF p_provider_receipt IS NULL OR length(p_provider_receipt) NOT BETWEEN 1 AND 200 OR p_provider_receipt ~ '[[:cntrl:]]'
      OR (item.channel='email' AND p_provider_receipt !~ '^gmail:[A-Za-z0-9._-]{1,194}$')
      OR (item.channel='sms' AND p_provider_receipt !~ '^vonage:[A-Fa-f0-9-]{36}$') THEN
      RAISE EXCEPTION 'portal delivery receipt is invalid' USING ERRCODE='22023';
    END IF;
    next_status:='delivered';next_failure:=NULL;event_name:='accepted';
  ELSIF p_provider_receipt IS NOT NULL THEN
    RAISE EXCEPTION 'provider receipt is not valid for a failed outcome' USING ERRCODE='22023';
  ELSIF p_outcome='provider_rejected' THEN
    next_status:='failed';next_failure:='provider_rejected';event_name:='rejected';
  ELSIF p_outcome='provider_retryable' AND item.attempts<5 THEN
    delay_seconds:=LEAST(3600,30*(2^LEAST(item.attempts-1,7))::integer);
    next_status:='retry';next_failure:='provider_retryable';event_name:='retry_scheduled';
  ELSIF p_outcome='provider_retryable' THEN
    next_status:='failed';next_failure:='attempts_exhausted';event_name:='retry_exhausted';
  ELSE
    next_status:='review_required';next_failure:='provider_ambiguous';event_name:='ambiguous';
  END IF;
  INSERT INTO public.portal_delivery_outbox_events(event_id,agency_id,intent_id,actor_id,event_type,prior_status,next_status,
    attempt,failure_code,retry_after_seconds)
  VALUES(gen_random_uuid(),p_agency_id,p_intent_id,worker.worker_actor_id,event_name,'processing',next_status,item.attempts,next_failure,delay_seconds);
  RETURN QUERY UPDATE public.portal_delivery_outbox outbox
  SET status=next_status,failure_code=next_failure,provider_receipt=p_provider_receipt,
    available_at=CASE WHEN next_status='retry' THEN now_at+(delay_seconds*interval '1 second') ELSE outbox.available_at END,
    lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now_at
  WHERE outbox.agency_id=p_agency_id AND outbox.id=p_intent_id
  RETURNING outbox.id,outbox.status,outbox.attempts,outbox.failure_code,outbox.available_at;
END $$;

ALTER FUNCTION public.app_lease_portal_delivery(uuid,integer) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_finish_portal_delivery(uuid,uuid,uuid,text,text) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_lease_portal_delivery(uuid,integer) FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_finish_portal_delivery(uuid,uuid,uuid,text,text) FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_lease_portal_delivery(uuid,integer) TO ocs_portal_delivery_worker;
GRANT EXECUTE ON FUNCTION public.app_finish_portal_delivery(uuid,uuid,uuid,text,text) TO ocs_portal_delivery_worker;

COMMENT ON TABLE public.portal_delivery_worker_identities IS
  'Tenant-scoped allowlist from an explicitly provisioned worker database login to one fixed service actor; no credentials are stored here.';
COMMENT ON TABLE public.portal_delivery_outbox_events IS
  'Append-only, tenant-scoped state transition record. Provider payloads, addresses, response bodies, and receipts are deliberately excluded.';
COMMENT ON FUNCTION public.app_lease_portal_delivery(uuid,integer) IS
  'Leases one active-tenant provider intent. An expired processing lease is fenced to review_required and never reissued; only encrypted payload leaves the function.';
COMMENT ON FUNCTION public.app_finish_portal_delivery(uuid,uuid,uuid,text,text) IS
  'Fenced worker completion. Only an explicit HTTP 429 outcome may retry; ambiguous outcomes require manual reconciliation and are never replayed.';

COMMIT;
