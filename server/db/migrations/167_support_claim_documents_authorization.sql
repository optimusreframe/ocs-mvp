BEGIN;
-- Expand temporary support grants with an explicit, separate claim activity and document capabilities.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.support_access_grants'::regclass AND contype='c'
    AND (pg_get_constraintdef(oid) ILIKE '%requested_capabilities%' OR pg_get_constraintdef(oid) ILIKE '%approved_capabilities%')
  LOOP EXECUTE format('ALTER TABLE public.support_access_grants DROP CONSTRAINT %I',c.conname); END LOOP;
END $$;
ALTER TABLE public.support_access_grants
  ADD CONSTRAINT support_access_requested_capabilities_size CHECK (cardinality(requested_capabilities) BETWEEN 1 AND 4),
  ADD CONSTRAINT support_access_requested_capabilities_values CHECK (public.app_text_array_is_unique(requested_capabilities) AND requested_capabilities <@ ARRAY['claim.read','claim.update','claim.activity.read','claim.documents.read']::text[]),
  ADD CONSTRAINT support_access_approved_capabilities_values CHECK (approved_capabilities IS NULL OR (public.app_text_array_is_unique(approved_capabilities) AND approved_capabilities <@ ARRAY['claim.read','claim.update','claim.activity.read','claim.documents.read']::text[])),
  ADD CONSTRAINT support_access_approved_status_scope CHECK (status NOT IN ('approved','active','expired','revoked') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND cardinality(approved_capabilities) BETWEEN 1 AND 4 AND expires_at IS NOT NULL));
CREATE OR REPLACE FUNCTION app_request_support_access(p_session_hash bytea,p_grant_id uuid,p_agency_id uuid,p_claim_id uuid,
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
    OR cardinality(p_capabilities) NOT BETWEEN 1 AND 4 OR NOT public.app_text_array_is_unique(p_capabilities)
    OR NOT (p_capabilities <@ ARRAY['claim.read','claim.update','claim.activity.read','claim.documents.read']::text[]) OR p_duration_ms NOT BETWEEN 60000 AND 3600000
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


CREATE OR REPLACE FUNCTION app_review_support_access(p_agency_id uuid,p_grant_id uuid,p_expected_version integer,p_decision text,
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
  IF p_decision='approved' AND (p_approved_capabilities IS NULL OR cardinality(p_approved_capabilities) NOT BETWEEN 1 AND 4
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


DROP FUNCTION app_authorize_active_support_claim_read(bytea,uuid,uuid,text);

CREATE FUNCTION app_authorize_active_support_claim_read(
  p_session_hash bytea,
  p_agency_id uuid,
  p_claim_id uuid,
  p_capability text DEFAULT 'claim.read'
)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  actor_id uuid;
  policy_enabled boolean;
  claim_found boolean;
  grant_found boolean;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash)<>32 OR p_agency_id IS NULL OR p_claim_id IS NULL
    OR p_capability IS NULL OR p_capability NOT IN ('claim.read','claim.activity.read','claim.documents.read')
    OR p_agency_id IS DISTINCT FROM nullif(current_setting('ocs.agency_id',true),'')::uuid THEN
    RETURN false;
  END IF;

  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.support_access.request');
  IF actor_id IS NULL THEN RETURN false; END IF;

  SELECT agency.status='active' AND claim.status NOT IN ('closed','deleted') INTO claim_found
    FROM public.claims AS claim
    JOIN public.clients AS client ON client.agency_id=claim.agency_id AND client.id=claim.client_id AND client.status<>'deleted'
    JOIN public.agencies AS agency ON agency.id=claim.agency_id
    WHERE claim.agency_id=p_agency_id AND claim.id=p_claim_id
    FOR SHARE OF agency,client,claim;
  IF NOT coalesce(claim_found,false) THEN RETURN false; END IF;

  SELECT policy.enabled INTO policy_enabled FROM public.agency_support_access_policies AS policy
    WHERE policy.agency_id=p_agency_id FOR SHARE;
  IF NOT coalesce(policy_enabled,false) THEN RETURN false; END IF;

  PERFORM grant_row.id FROM public.support_access_grants AS grant_row
    WHERE grant_row.agency_id=p_agency_id AND grant_row.claim_id=p_claim_id AND grant_row.requester_id=actor_id
      AND grant_row.status='active' AND grant_row.expires_at>clock_timestamp()
      AND (CASE WHEN p_capability='claim.activity.read' THEN grant_row.approved_capabilities @> ARRAY['claim.read','claim.activity.read']::text[] WHEN p_capability='claim.documents.read' THEN grant_row.approved_capabilities @> ARRAY['claim.read','claim.documents.read']::text[] ELSE 'claim.read'=ANY(grant_row.approved_capabilities) END)
    FOR SHARE OF grant_row;
  grant_found:=FOUND;
  RETURN grant_found;
END
$$;

REVOKE ALL ON FUNCTION app_authorize_active_support_claim_read(bytea,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_authorize_active_support_claim_read(bytea,uuid,uuid,text) TO ocs_app;

COMMENT ON FUNCTION app_authorize_active_support_claim_read(bytea,uuid,uuid,text) IS
  'Authorizes only an active platform operator own grant for one exact claim read; locks tenant policy, claim/client, session/operator and grant until the surrounding transaction ends.';

REVOKE ALL ON FUNCTION app_request_support_access(bytea,uuid,uuid,uuid,text[],bigint,text,uuid,bytea,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_request_support_access(bytea,uuid,uuid,uuid,text[],bigint,text,uuid,bytea,bytea) TO ocs_app;
REVOKE ALL ON FUNCTION app_review_support_access(uuid,uuid,integer,text,text[],text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_review_support_access(uuid,uuid,integer,text,text[],text,uuid) TO ocs_app;
COMMIT;
