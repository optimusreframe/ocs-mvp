BEGIN;

CREATE TABLE agency_support_access_policies (
  agency_id uuid PRIMARY KEY REFERENCES agencies(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  max_duration_ms bigint NOT NULL DEFAULT 900000 CHECK (max_duration_ms BETWEEN 60000 AND 3600000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid REFERENCES auth_principals(id),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE support_access_grants (
  id uuid PRIMARY KEY,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  claim_id uuid NOT NULL,
  requester_id uuid NOT NULL REFERENCES auth_principals(id),
  requested_capabilities text[] NOT NULL CHECK (cardinality(requested_capabilities) BETWEEN 1 AND 2),
  requested_duration_ms bigint NOT NULL CHECK (requested_duration_ms BETWEEN 60000 AND 3600000),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 500),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','denied','active','expired','revoked')),
  reviewed_by uuid REFERENCES auth_principals(id),
  reviewed_at timestamptz,
  decision_reason text,
  approved_capabilities text[],
  expires_at timestamptz,
  activated_at timestamptz,
  expired_at timestamptz,
  revoked_by uuid REFERENCES auth_principals(id),
  revoked_at timestamptz,
  revocation_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (agency_id,claim_id) REFERENCES claims(agency_id,id),
  CHECK (public.app_text_array_is_unique(requested_capabilities)),
  CHECK (requested_capabilities <@ ARRAY['claim.read','claim.update']::text[]),
  CHECK (approved_capabilities IS NULL OR (public.app_text_array_is_unique(approved_capabilities) AND approved_capabilities <@ ARRAY['claim.read','claim.update']::text[])),
  CHECK (status NOT IN ('approved','active','expired','revoked') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND cardinality(approved_capabilities) BETWEEN 1 AND 2 AND expires_at IS NOT NULL)),
  CHECK (status NOT IN ('active','expired','revoked') OR activated_at IS NOT NULL),
  CHECK (status<>'expired' OR expired_at IS NOT NULL),
  CHECK (status<>'revoked' OR (revoked_by IS NOT NULL AND revoked_at IS NOT NULL AND length(btrim(revocation_reason)) BETWEEN 10 AND 500))
);

CREATE INDEX support_access_grants_agency_created_idx ON support_access_grants(agency_id,created_at DESC,id DESC);
CREATE INDEX support_access_grants_requester_created_idx ON support_access_grants(requester_id,created_at DESC,id DESC);
CREATE INDEX support_access_grants_active_scope_idx ON support_access_grants(agency_id,claim_id,requester_id,expires_at) WHERE status='active';

ALTER TABLE agency_support_access_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_support_access_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_support_access_policies
  USING (agency_id=nullif(current_setting('ocs.agency_id',true),'')::uuid)
  WITH CHECK (agency_id=nullif(current_setting('ocs.agency_id',true),'')::uuid);
ALTER TABLE support_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_access_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_access_grants
  USING (agency_id=nullif(current_setting('ocs.agency_id',true),'')::uuid)
  WITH CHECK (agency_id=nullif(current_setting('ocs.agency_id',true),'')::uuid);

CREATE TABLE support_access_grant_events (
  event_id uuid PRIMARY KEY,
  grant_id uuid NOT NULL REFERENCES support_access_grants(id),
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_principal_id uuid NOT NULL REFERENCES auth_principals(id),
  event_type text NOT NULL CHECK (event_type IN ('requested','approved','denied','activated','revoked')),
  prior_status text CHECK (prior_status IS NULL OR prior_status IN ('requested','approved','denied','active','expired','revoked')),
  next_status text NOT NULL CHECK (next_status IN ('requested','approved','denied','active','expired','revoked')),
  next_version integer NOT NULL CHECK (next_version > 0),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_access_grant_events_scope_idx ON support_access_grant_events(agency_id,grant_id,occurred_at DESC,event_id DESC);

CREATE TABLE support_access_grant_idempotency (
  requester_id uuid NOT NULL REFERENCES auth_principals(id),
  key_hash bytea NOT NULL CHECK (octet_length(key_hash)=32),
  request_hash bytea NOT NULL CHECK (octet_length(request_hash)=32),
  grant_id uuid NOT NULL UNIQUE REFERENCES support_access_grants(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(requester_id,key_hash)
);

CREATE FUNCTION reject_support_access_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'support access grant events are immutable' USING ERRCODE='55000';
END
$$;
CREATE TRIGGER support_access_grant_events_immutable
BEFORE UPDATE OR DELETE ON support_access_grant_events
FOR EACH ROW EXECUTE FUNCTION reject_support_access_event_mutation();

CREATE FUNCTION support_access_grant_projection(p_grant public.support_access_grants)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object(
    'id',(p_grant).id,'agencyId',(p_grant).agency_id,'claimId',(p_grant).claim_id,
    'requesterId',(p_grant).requester_id,'requestedCapabilities',(p_grant).requested_capabilities,
    'requestedDurationMs',(p_grant).requested_duration_ms,'reason',(p_grant).reason,'status',(p_grant).status,
    'reviewedBy',(p_grant).reviewed_by,'reviewedAt',CASE WHEN (p_grant).reviewed_at IS NULL THEN NULL ELSE to_char((p_grant).reviewed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END,
    'decisionReason',(p_grant).decision_reason,'approvedCapabilities',(p_grant).approved_capabilities,
    'expiresAt',CASE WHEN (p_grant).expires_at IS NULL THEN NULL ELSE to_char((p_grant).expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END,
    'activatedAt',CASE WHEN (p_grant).activated_at IS NULL THEN NULL ELSE to_char((p_grant).activated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END,
    'revokedBy',(p_grant).revoked_by,
    'revokedAt',CASE WHEN (p_grant).revoked_at IS NULL THEN NULL ELSE to_char((p_grant).revoked_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END,
    'revocationReason',(p_grant).revocation_reason,'version',(p_grant).version,
    'createdAt',to_char((p_grant).created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'updatedAt',to_char((p_grant).updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  )
$$;

CREATE FUNCTION app_update_support_access_policy(p_agency_id uuid,p_enabled boolean,p_max_duration_ms bigint,p_expected_version integer)
RETURNS TABLE(outcome text,enabled boolean,max_duration_ms bigint,version integer,updated_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_version integer; updated_row public.agency_support_access_policies%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM nullif(current_setting('ocs.agency_id',true),'')::uuid OR actor_id IS NULL
    OR p_enabled IS NULL OR p_max_duration_ms NOT BETWEEN 60000 AND 3600000 OR p_expected_version<1 THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::boolean,NULL::bigint,NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships AS membership JOIN public.agencies AS agency ON agency.id=membership.agency_id
    JOIN public.auth_principals AS principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::boolean,NULL::bigint,NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  INSERT INTO public.agency_support_access_policies(agency_id,enabled,max_duration_ms,version,updated_by)
    VALUES(p_agency_id,p_enabled,p_max_duration_ms,1,actor_id) ON CONFLICT(agency_id) DO NOTHING;
  SELECT policy.version INTO current_version FROM public.agency_support_access_policies AS policy WHERE policy.agency_id=p_agency_id FOR UPDATE;
  IF current_version<>p_expected_version THEN
    RETURN QUERY SELECT 'stale'::text,NULL::boolean,NULL::bigint,current_version,NULL::timestamptz; RETURN;
  END IF;
  UPDATE public.agency_support_access_policies AS policy SET enabled=p_enabled,max_duration_ms=p_max_duration_ms,
    version=policy.version+1,updated_by=actor_id,updated_at=clock_timestamp()
    WHERE policy.agency_id=p_agency_id RETURNING policy.* INTO updated_row;
  RETURN QUERY SELECT 'updated'::text,updated_row.enabled,updated_row.max_duration_ms,updated_row.version,updated_row.updated_at;
END
$$;

CREATE FUNCTION app_request_support_access(p_session_hash bytea,p_grant_id uuid,p_agency_id uuid,p_claim_id uuid,
  p_capabilities text[],p_duration_ms bigint,p_reason text,p_event_id uuid,p_key_hash bytea,p_request_hash bytea)
RETURNS TABLE(outcome text,grant_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; policy_row public.agency_support_access_policies%ROWTYPE; inserted public.support_access_grants%ROWTYPE; current_row public.support_access_grants%ROWTYPE; prior_hash bytea;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.support_access.request');
  IF actor_id IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  IF p_key_hash IS NULL OR octet_length(p_key_hash)<>32 OR p_request_hash IS NULL OR octet_length(p_request_hash)<>32 THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor_id::text||':'||encode(p_key_hash,'hex'),0));
  SELECT idem.request_hash INTO prior_hash FROM public.support_access_grant_idempotency AS idem
    WHERE idem.requester_id=actor_id AND idem.key_hash=p_key_hash FOR UPDATE;
  IF FOUND THEN
    IF prior_hash IS DISTINCT FROM p_request_hash THEN RETURN QUERY SELECT 'idempotency_conflict'::text,NULL::jsonb; RETURN; END IF;
    SELECT grant_row.* INTO current_row FROM public.support_access_grant_idempotency AS idem
      JOIN public.support_access_grants AS grant_row ON grant_row.id=idem.grant_id
      WHERE idem.requester_id=actor_id AND idem.key_hash=p_key_hash FOR UPDATE OF grant_row;
    RETURN QUERY SELECT 'replayed'::text,public.support_access_grant_projection(current_row); RETURN;
  END IF;
  IF p_grant_id IS NULL OR p_event_id IS NULL OR p_agency_id IS NULL OR p_claim_id IS NULL OR p_capabilities IS NULL
    OR cardinality(p_capabilities) NOT BETWEEN 1 AND 2 OR NOT public.app_text_array_is_unique(p_capabilities)
    OR NOT (p_capabilities <@ ARRAY['claim.read','claim.update']::text[]) OR p_duration_ms NOT BETWEEN 60000 AND 3600000
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 500 THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  SELECT policy.* INTO policy_row FROM public.agency_support_access_policies AS policy WHERE policy.agency_id=p_agency_id FOR SHARE;
  IF NOT FOUND OR NOT policy_row.enabled THEN RETURN QUERY SELECT 'policy_disabled'::text,NULL::jsonb; RETURN; END IF;
  IF p_duration_ms>policy_row.max_duration_ms THEN RETURN QUERY SELECT 'duration_exceeds_policy'::text,NULL::jsonb; RETURN; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.agencies AS agency JOIN public.claims AS claim ON claim.agency_id=agency.id
    WHERE agency.id=p_agency_id AND agency.status='active' AND claim.id=p_claim_id AND claim.status NOT IN ('closed','deleted')) THEN
    RETURN QUERY SELECT 'claim_unavailable'::text,NULL::jsonb; RETURN;
  END IF;
  INSERT INTO public.support_access_grants(id,agency_id,claim_id,requester_id,requested_capabilities,requested_duration_ms,reason)
    VALUES(p_grant_id,p_agency_id,p_claim_id,actor_id,p_capabilities,p_duration_ms,btrim(p_reason)) RETURNING * INTO inserted;
  INSERT INTO public.support_access_grant_idempotency(requester_id,key_hash,request_hash,grant_id)
    VALUES(actor_id,p_key_hash,p_request_hash,inserted.id);
  INSERT INTO public.support_access_grant_events(event_id,grant_id,agency_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,inserted.id,inserted.agency_id,actor_id,'requested',NULL,inserted.status,inserted.version);
  RETURN QUERY SELECT 'created'::text,public.support_access_grant_projection(inserted);
END
$$;

CREATE FUNCTION app_list_my_support_access(p_session_hash bytea)
RETURNS SETOF jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.support_access.request');
  IF actor_id IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT public.support_access_grant_projection(grant_row)
    FROM public.support_access_grants AS grant_row WHERE grant_row.requester_id=actor_id
    ORDER BY grant_row.created_at DESC,grant_row.id DESC LIMIT 100;
END
$$;

CREATE FUNCTION app_review_support_access(p_agency_id uuid,p_grant_id uuid,p_expected_version integer,p_decision text,
  p_approved_capabilities text[],p_reason text,p_event_id uuid)
RETURNS TABLE(outcome text,grant_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_row public.support_access_grants%ROWTYPE; policy_row public.agency_support_access_policies%ROWTYPE; updated_row public.support_access_grants%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM nullif(current_setting('ocs.agency_id',true),'')::uuid OR actor_id IS NULL
    OR p_grant_id IS NULL OR p_expected_version<1 OR p_event_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approved','denied')
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 500 THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships AS membership JOIN public.agencies AS agency ON agency.id=membership.agency_id
    JOIN public.auth_principals AS principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
  END IF;
  SELECT grant_row.* INTO current_row FROM public.support_access_grants AS grant_row
    WHERE grant_row.agency_id=p_agency_id AND grant_row.id=p_grant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,public.support_access_grant_projection(current_row); RETURN; END IF;
  IF current_row.status<>'requested' THEN RETURN QUERY SELECT 'not_pending'::text,public.support_access_grant_projection(current_row); RETURN; END IF;
  IF current_row.requester_id=actor_id THEN RETURN QUERY SELECT 'self_review'::text,NULL::jsonb; RETURN; END IF;
  SELECT policy.* INTO policy_row FROM public.agency_support_access_policies AS policy WHERE policy.agency_id=p_agency_id FOR SHARE;
  IF p_decision='approved' AND (NOT coalesce(policy_row.enabled,false) OR current_row.requested_duration_ms>policy_row.max_duration_ms) THEN
    RETURN QUERY SELECT 'policy_disabled'::text,NULL::jsonb; RETURN;
  END IF;
  IF p_decision='approved' AND (p_approved_capabilities IS NULL OR cardinality(p_approved_capabilities) NOT BETWEEN 1 AND 2
    OR NOT public.app_text_array_is_unique(p_approved_capabilities) OR NOT (p_approved_capabilities <@ current_row.requested_capabilities)) THEN
    RETURN QUERY SELECT 'invalid_scope'::text,NULL::jsonb; RETURN;
  END IF;
  UPDATE public.support_access_grants AS grant_row SET status=p_decision,reviewed_by=actor_id,reviewed_at=clock_timestamp(),
    decision_reason=btrim(p_reason),approved_capabilities=CASE WHEN p_decision='approved' THEN p_approved_capabilities ELSE NULL END,
    expires_at=CASE WHEN p_decision='approved' THEN clock_timestamp()+current_row.requested_duration_ms*interval '1 millisecond' ELSE NULL END,
    version=grant_row.version+1,updated_at=clock_timestamp()
    WHERE grant_row.agency_id=p_agency_id AND grant_row.id=p_grant_id RETURNING grant_row.* INTO updated_row;
  INSERT INTO public.support_access_grant_events(event_id,grant_id,agency_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,updated_row.id,updated_row.agency_id,actor_id,p_decision,current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'reviewed'::text,public.support_access_grant_projection(updated_row);
END
$$;

CREATE FUNCTION app_activate_support_access(p_session_hash bytea,p_grant_id uuid,p_expected_version integer,p_event_id uuid)
RETURNS TABLE(outcome text,grant_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_row public.support_access_grants%ROWTYPE; updated_row public.support_access_grants%ROWTYPE;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.support_access.request');
  IF actor_id IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  IF p_grant_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL THEN RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN; END IF;
  SELECT grant_row.* INTO current_row FROM public.support_access_grants AS grant_row WHERE grant_row.id=p_grant_id FOR UPDATE;
  IF NOT FOUND OR current_row.requester_id<>actor_id THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,public.support_access_grant_projection(current_row); RETURN; END IF;
  IF current_row.status<>'approved' THEN RETURN QUERY SELECT 'not_approved'::text,public.support_access_grant_projection(current_row); RETURN; END IF;
  IF current_row.expires_at<=clock_timestamp() THEN RETURN QUERY SELECT 'expired'::text,public.support_access_grant_projection(current_row); RETURN; END IF;
  UPDATE public.support_access_grants AS grant_row SET status='active',activated_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp()
    WHERE grant_row.id=p_grant_id RETURNING grant_row.* INTO updated_row;
  INSERT INTO public.support_access_grant_events(event_id,grant_id,agency_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,updated_row.id,updated_row.agency_id,actor_id,'activated',current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'activated'::text,public.support_access_grant_projection(updated_row);
END
$$;

CREATE FUNCTION app_revoke_support_access(p_session_hash bytea,p_grant_id uuid,p_expected_version integer,p_reason text,p_event_id uuid)
RETURNS TABLE(outcome text,grant_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_row public.support_access_grants%ROWTYPE; updated_row public.support_access_grants%ROWTYPE;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.support_access.request');
  IF actor_id IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  IF p_grant_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL THEN RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 500 THEN RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN; END IF;
  SELECT grant_row.* INTO current_row FROM public.support_access_grants AS grant_row WHERE grant_row.id=p_grant_id FOR UPDATE;
  IF NOT FOUND OR current_row.requester_id<>actor_id THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,public.support_access_grant_projection(current_row); RETURN; END IF;
  IF current_row.status NOT IN ('approved','active') THEN RETURN QUERY SELECT 'not_revocable'::text,public.support_access_grant_projection(current_row); RETURN; END IF;
  UPDATE public.support_access_grants AS grant_row SET status='revoked',revoked_by=actor_id,revoked_at=clock_timestamp(),
    revocation_reason=btrim(p_reason),version=version+1,updated_at=clock_timestamp()
    WHERE grant_row.id=p_grant_id RETURNING grant_row.* INTO updated_row;
  INSERT INTO public.support_access_grant_events(event_id,grant_id,agency_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,updated_row.id,updated_row.agency_id,actor_id,'revoked',current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'revoked'::text,public.support_access_grant_projection(updated_row);
END
$$;

CREATE FUNCTION app_admin_revoke_support_access(p_agency_id uuid,p_grant_id uuid,p_expected_version integer,p_reason text,p_event_id uuid)
RETURNS TABLE(outcome text,grant_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_row public.support_access_grants%ROWTYPE; updated_row public.support_access_grants%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM nullif(current_setting('ocs.agency_id',true),'')::uuid OR actor_id IS NULL
    OR p_grant_id IS NULL OR p_expected_version<1 OR p_event_id IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 500 THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships AS membership JOIN public.agencies AS agency ON agency.id=membership.agency_id
    JOIN public.auth_principals AS principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
  END IF;
  SELECT grant_row.* INTO current_row FROM public.support_access_grants AS grant_row
    WHERE grant_row.agency_id=p_agency_id AND grant_row.id=p_grant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,public.support_access_grant_projection(current_row); RETURN; END IF;
  IF current_row.status NOT IN ('approved','active') THEN RETURN QUERY SELECT 'not_revocable'::text,public.support_access_grant_projection(current_row); RETURN; END IF;
  UPDATE public.support_access_grants AS grant_row SET status='revoked',revoked_by=actor_id,revoked_at=clock_timestamp(),
    revocation_reason=btrim(p_reason),version=grant_row.version+1,updated_at=clock_timestamp()
    WHERE grant_row.agency_id=p_agency_id AND grant_row.id=p_grant_id RETURNING grant_row.* INTO updated_row;
  INSERT INTO public.support_access_grant_events(event_id,grant_id,agency_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,updated_row.id,updated_row.agency_id,actor_id,'revoked',current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'revoked'::text,public.support_access_grant_projection(updated_row);
END
$$;

REVOKE ALL ON TABLE agency_support_access_policies,support_access_grants,support_access_grant_events FROM PUBLIC,ocs_app;
REVOKE ALL ON TABLE support_access_grant_idempotency FROM PUBLIC,ocs_app;
GRANT SELECT ON TABLE agency_support_access_policies,support_access_grants TO ocs_app;
REVOKE ALL ON FUNCTION reject_support_access_event_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION support_access_grant_projection(public.support_access_grants) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_update_support_access_policy(uuid,boolean,bigint,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_request_support_access(bytea,uuid,uuid,uuid,text[],bigint,text,uuid,bytea,bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_list_my_support_access(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_review_support_access(uuid,uuid,integer,text,text[],text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_activate_support_access(bytea,uuid,integer,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_revoke_support_access(bytea,uuid,integer,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_admin_revoke_support_access(uuid,uuid,integer,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_update_support_access_policy(uuid,boolean,bigint,integer) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_request_support_access(bytea,uuid,uuid,uuid,text[],bigint,text,uuid,bytea,bytea) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_list_my_support_access(bytea) TO ocs_app;
GRANT EXECUTE ON FUNCTION support_access_grant_projection(public.support_access_grants) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_review_support_access(uuid,uuid,integer,text,text[],text,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_activate_support_access(bytea,uuid,integer,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_revoke_support_access(bytea,uuid,integer,text,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_admin_revoke_support_access(uuid,uuid,integer,text,uuid) TO ocs_app;

COMMENT ON TABLE support_access_grants IS 'Tenant-reviewed, claim-specific, time-bounded support access proposals. Approval is not entitlement; activation and every data sink must reauthorize.';
COMMENT ON TABLE support_access_grant_events IS 'Append-only minimized lifecycle events for support access grants; no claim content, contact information, or free-text reasons.';

COMMIT;
