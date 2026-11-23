BEGIN;

CREATE TABLE contact_challenge_key_registration_requests (
  id uuid PRIMARY KEY,
  requester_id uuid NOT NULL,
  key_ids text[] NOT NULL CHECK (cardinality(key_ids) BETWEEN 1 AND 8 AND public.app_text_array_is_unique(key_ids)),
  key_commitments bytea[] NOT NULL CHECK (cardinality(key_commitments)=cardinality(key_ids)),
  reason_code text NOT NULL CHECK (reason_code IN ('initial_setup','planned_rotation','recovery_restore')),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','expired','cancelled')),
  reviewed_by uuid,
  decision_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '24 hours'),
  reviewed_at timestamptz,
  CHECK ((status='requested' AND reviewed_by IS NULL AND reviewed_at IS NULL AND decision_reason IS NULL)
    OR (status='cancelled' AND reviewed_by IS NULL AND reviewed_at IS NOT NULL AND decision_reason IS NOT NULL)
    OR (status IN ('approved','rejected','expired') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND decision_reason IS NOT NULL))
);
CREATE INDEX contact_key_registration_request_queue_idx ON contact_challenge_key_registration_requests(status,created_at DESC,id DESC);
REVOKE ALL ON contact_challenge_key_registration_requests FROM PUBLIC,ocs_app;

CREATE TABLE contact_challenge_key_registration_idempotency (
  requester_id uuid NOT NULL,
  key_hash bytea NOT NULL CHECK (octet_length(key_hash)=32),
  request_hash bytea NOT NULL CHECK (octet_length(request_hash)=32),
  request_id uuid NOT NULL UNIQUE REFERENCES contact_challenge_key_registration_requests(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(requester_id,key_hash)
);
REVOKE ALL ON contact_challenge_key_registration_idempotency FROM PUBLIC,ocs_app;

CREATE TABLE contact_challenge_key_registration_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES contact_challenge_key_registration_requests(id),
  actor_principal_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('requested','approved','rejected','expired','cancelled')),
  prior_status text,
  next_status text NOT NULL,
  next_version integer NOT NULL CHECK (next_version>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON contact_challenge_key_registration_events FROM PUBLIC,ocs_app;
CREATE FUNCTION app_reject_contact_key_registration_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'contact key registration audit entries are immutable' USING ERRCODE='55000'; END $$;
REVOKE ALL ON FUNCTION app_reject_contact_key_registration_event_mutation() FROM PUBLIC;
CREATE TRIGGER contact_key_registration_events_immutable BEFORE UPDATE OR DELETE ON contact_challenge_key_registration_events
FOR EACH ROW EXECUTE FUNCTION app_reject_contact_key_registration_event_mutation();

CREATE FUNCTION app_contact_key_registration_projection(p_row public.contact_challenge_key_registration_requests)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object('id',p_row.id,'requesterId',p_row.requester_id,'keyIds',p_row.key_ids,
    'reasonCode',p_row.reason_code,'status',p_row.status,'reviewedBy',p_row.reviewed_by,
    'decisionReason',p_row.decision_reason,'version',p_row.version,'createdAt',p_row.created_at,
    'expiresAt',p_row.expires_at,'reviewedAt',p_row.reviewed_at)
$$;
REVOKE ALL ON FUNCTION app_contact_key_registration_projection(public.contact_challenge_key_registration_requests) FROM PUBLIC;

CREATE FUNCTION app_request_contact_key_registration(p_session_hash bytea,p_request_id uuid,p_key_ids text[],p_commitments bytea[],
  p_reason_code text,p_key_hash bytea,p_request_hash bytea,p_event_id uuid)
RETURNS TABLE(outcome text,request_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; inserted public.contact_challenge_key_registration_requests%ROWTYPE; prior_hash bytea; entry_index integer;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  IF p_request_id IS NULL OR p_event_id IS NULL OR p_key_hash IS NULL OR octet_length(p_key_hash)<>32
    OR p_request_hash IS NULL OR octet_length(p_request_hash)<>32 THEN RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor_id::text||':'||encode(p_key_hash,'hex'),0));
  SELECT idem.request_hash INTO prior_hash FROM public.contact_challenge_key_registration_idempotency AS idem
    WHERE idem.requester_id=actor_id AND idem.key_hash=p_key_hash FOR UPDATE;
  IF FOUND THEN
    IF prior_hash IS DISTINCT FROM p_request_hash THEN RETURN QUERY SELECT 'idempotency_conflict'::text,NULL::jsonb; RETURN; END IF;
    SELECT request_row.* INTO inserted FROM public.contact_challenge_key_registration_idempotency AS idem
      JOIN public.contact_challenge_key_registration_requests AS request_row ON request_row.id=idem.request_id
      WHERE idem.requester_id=actor_id AND idem.key_hash=p_key_hash FOR UPDATE OF request_row;
    RETURN QUERY SELECT 'replayed'::text,public.app_contact_key_registration_projection(inserted); RETURN;
  END IF;
  IF p_key_ids IS NULL OR cardinality(p_key_ids) NOT BETWEEN 1 AND 8 OR NOT public.app_text_array_is_unique(p_key_ids)
    OR p_commitments IS NULL OR cardinality(p_commitments)<>cardinality(p_key_ids)
    OR p_reason_code IS NULL OR p_reason_code NOT IN ('initial_setup','planned_rotation','recovery_restore') THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  FOR entry_index IN 1..cardinality(p_key_ids) LOOP
    IF p_key_ids[entry_index] IS NULL OR p_key_ids[entry_index] !~ '^[A-Za-z0-9._-]{1,32}$' OR p_commitments[entry_index] IS NULL OR octet_length(p_commitments[entry_index])<>32 THEN
      RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
    END IF;
  END LOOP;
  INSERT INTO public.contact_challenge_key_registration_requests(id,requester_id,key_ids,key_commitments,reason_code)
    VALUES(p_request_id,actor_id,p_key_ids,p_commitments,p_reason_code) RETURNING * INTO inserted;
  INSERT INTO public.contact_challenge_key_registration_idempotency(requester_id,key_hash,request_hash,request_id)
    VALUES(actor_id,p_key_hash,p_request_hash,inserted.id);
  INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,inserted.id,actor_id,'requested',NULL,inserted.status,inserted.version);
  RETURN QUERY SELECT 'created'::text,public.app_contact_key_registration_projection(inserted);
END $$;

CREATE FUNCTION app_list_contact_key_registration_requests(p_session_hash bytea)
RETURNS SETOF jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT public.app_contact_key_registration_projection(request_row)
    FROM public.contact_challenge_key_registration_requests AS request_row ORDER BY request_row.created_at DESC,request_row.id DESC LIMIT 100;
END $$;

CREATE FUNCTION app_cancel_contact_key_registration(p_session_hash bytea,p_request_id uuid,p_expected_version integer,p_event_id uuid)
RETURNS TABLE(outcome text,request_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_row public.contact_challenge_key_registration_requests%ROWTYPE; updated_row public.contact_challenge_key_registration_requests%ROWTYPE;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  SELECT request_row.* INTO current_row FROM public.contact_challenge_key_registration_requests AS request_row WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND OR current_row.requester_id<>actor_id THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,public.app_contact_key_registration_projection(current_row); RETURN; END IF;
  IF current_row.status<>'requested' THEN RETURN QUERY SELECT 'not_pending'::text,public.app_contact_key_registration_projection(current_row); RETURN; END IF;
  IF current_row.expires_at<=clock_timestamp() THEN
    UPDATE public.contact_challenge_key_registration_requests SET status='expired',reviewed_by=actor_id,decision_reason='Request expired before cancellation.',reviewed_at=clock_timestamp(),version=version+1 WHERE id=p_request_id RETURNING * INTO updated_row;
    INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
      VALUES(p_event_id,p_request_id,actor_id,'expired',current_row.status,updated_row.status,updated_row.version);
    RETURN QUERY SELECT 'expired'::text,public.app_contact_key_registration_projection(updated_row); RETURN;
  END IF;
  UPDATE public.contact_challenge_key_registration_requests SET status='cancelled',reviewed_by=NULL,decision_reason='Cancelled by requester.',reviewed_at=clock_timestamp(),version=version+1
    WHERE id=p_request_id RETURNING * INTO updated_row;
  INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,p_request_id,actor_id,'cancelled',current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'cancelled'::text,public.app_contact_key_registration_projection(updated_row);
END $$;

CREATE FUNCTION app_review_contact_key_registration(p_session_hash bytea,p_request_id uuid,p_expected_version integer,
  p_decision text,p_reason text,p_key_ids text[],p_commitments bytea[],p_event_id uuid)
RETURNS TABLE(outcome text,request_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_row public.contact_challenge_key_registration_requests%ROWTYPE; updated_row public.contact_challenge_key_registration_requests%ROWTYPE; registration_outcome text;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected')
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 500 THEN RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN; END IF;
  SELECT request_row.* INTO current_row FROM public.contact_challenge_key_registration_requests AS request_row WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,public.app_contact_key_registration_projection(current_row); RETURN; END IF;
  IF current_row.status<>'requested' THEN RETURN QUERY SELECT 'not_pending'::text,public.app_contact_key_registration_projection(current_row); RETURN; END IF;
  IF current_row.requester_id=actor_id THEN RETURN QUERY SELECT 'self_review'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.expires_at<=clock_timestamp() THEN
    UPDATE public.contact_challenge_key_registration_requests SET status='expired',reviewed_by=actor_id,decision_reason='Request expired before review.',reviewed_at=clock_timestamp(),version=version+1 WHERE id=p_request_id RETURNING * INTO updated_row;
    INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
      VALUES(p_event_id,p_request_id,actor_id,'expired',current_row.status,updated_row.status,updated_row.version);
    RETURN QUERY SELECT 'expired'::text,public.app_contact_key_registration_projection(updated_row); RETURN;
  END IF;
  IF p_decision='approved' THEN
    IF p_key_ids IS DISTINCT FROM current_row.key_ids OR p_commitments IS DISTINCT FROM current_row.key_commitments THEN
      RETURN QUERY SELECT 'keyring_changed'::text,NULL::jsonb; RETURN;
    END IF;
    SELECT registered.outcome INTO registration_outcome FROM public.app_register_contact_challenge_keyring(
      p_session_hash,current_row.key_ids,current_row.key_commitments,current_row.reason_code) AS registered;
    IF registration_outcome='key_id_reused' THEN RETURN QUERY SELECT 'key_id_reused'::text,NULL::jsonb; RETURN; END IF;
    IF registration_outcome<>'registered' THEN RETURN QUERY SELECT registration_outcome::text,NULL::jsonb; RETURN; END IF;
  END IF;
  UPDATE public.contact_challenge_key_registration_requests SET status=p_decision,reviewed_by=actor_id,decision_reason=btrim(p_reason),reviewed_at=clock_timestamp(),version=version+1
    WHERE id=p_request_id RETURNING * INTO updated_row;
  INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,p_request_id,actor_id,p_decision,current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'reviewed'::text,public.app_contact_key_registration_projection(updated_row);
END $$;

REVOKE ALL ON FUNCTION app_request_contact_key_registration(bytea,uuid,text[],bytea[],text,bytea,bytea,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_list_contact_key_registration_requests(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_cancel_contact_key_registration(bytea,uuid,integer,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_review_contact_key_registration(bytea,uuid,integer,text,text,text[],bytea[],uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_request_contact_key_registration(bytea,uuid,text[],bytea[],text,bytea,bytea,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_list_contact_key_registration_requests(bytea) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_cancel_contact_key_registration(bytea,uuid,integer,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_review_contact_key_registration(bytea,uuid,integer,text,text,text[],bytea[],uuid) TO ocs_app;
REVOKE ALL ON FUNCTION app_register_contact_challenge_keyring(bytea,text[],bytea[],text) FROM ocs_app;

COMMENT ON TABLE contact_challenge_key_registration_requests IS 'Two-person platform approval requests. Stores key IDs and SHA-256 commitments only, never key bytes.';
COMMENT ON TABLE contact_challenge_key_registration_events IS 'Append-only audit of contact key registration requests and independent operator decisions.';

COMMIT;
