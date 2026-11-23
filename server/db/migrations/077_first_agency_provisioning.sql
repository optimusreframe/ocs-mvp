BEGIN;

-- Allow a verified, active OIDC principal with no membership to create one
-- initial tenant. The function is deliberately narrow and serializes by
-- locking both the staff session and principal before checking membership.
CREATE FUNCTION app_provision_first_agency(
  p_session_hash bytea,
  p_agency_id uuid,
  p_membership_id uuid,
  p_workflow_id uuid,
  p_display_name text,
  p_request_id text
) RETURNS TABLE (
  agency_id uuid,
  display_name text,
  membership_id uuid,
  role text,
  created boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  principal_id uuid;
  existing_agency record;
  normalized_name text := btrim(coalesce(p_display_name, ''));
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash) <> 32
    OR p_agency_id IS NULL OR p_membership_id IS NULL OR p_workflow_id IS NULL
    OR length(normalized_name) NOT BETWEEN 1 AND 120
    OR normalized_name ~ '[[:cntrl:]]'
    OR length(coalesce(p_request_id, '')) NOT BETWEEN 1 AND 200 THEN
    RETURN;
  END IF;

  SELECT session.principal_id INTO principal_id
  FROM public.auth_sessions AS session
  JOIN public.auth_identity_bindings AS binding
    ON binding.issuer=session.issuer AND binding.subject=session.subject
      AND binding.principal_id=session.principal_id AND binding.status='active'
  JOIN public.auth_principals AS principal
    ON principal.id=session.principal_id AND principal.status='active'
  WHERE session.session_hash=p_session_hash AND session.purpose='staff'
    AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
  -- Identity revocation must serialize with tenant creation just like session
  -- and principal revocation. Without this row lock an identity could be
  -- disabled after the active check but before the agency transaction commits.
  FOR UPDATE OF session, binding, principal;

  IF principal_id IS NULL THEN
    RETURN;
  END IF;

  SELECT agency.id AS agency_id, agency.display_name, member.id AS membership_id,
    member.role, member.status
  INTO existing_agency
  FROM public.memberships AS member
  JOIN public.agencies AS agency ON agency.id=member.agency_id
  WHERE member.user_id=principal_id
  ORDER BY member.created_at, member.agency_id
  LIMIT 1;

  IF FOUND THEN
    IF existing_agency.status='active' AND existing_agency.role='agency_admin'
      AND existing_agency.display_name=normalized_name THEN
      RETURN QUERY SELECT existing_agency.agency_id, existing_agency.display_name,
        existing_agency.membership_id, existing_agency.role, false;
      RETURN;
    END IF;
    RAISE EXCEPTION 'First-agency provisioning is unavailable for this identity.'
      USING ERRCODE='23505';
  END IF;

  INSERT INTO public.agencies(id,display_name,status) VALUES(p_agency_id,normalized_name,'active');
  INSERT INTO public.memberships(agency_id,id,user_id,role,status)
    VALUES(p_agency_id,p_membership_id,principal_id,'agency_admin','active');
  INSERT INTO public.claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions)
    VALUES(p_workflow_id,p_agency_id,1,'published','intake',
      '[{"key":"intake","label":"Intake"},{"key":"review","label":"Review"},{"key":"closed","label":"Closed"}]'::jsonb,
      '[{"key":"submit-review","from":"intake","to":"review","requiredDocumentTypes":["estimate"]},{"key":"close","from":"review","to":"closed"}]'::jsonb);
  INSERT INTO public.agency_access_policies(agency_id,role,client_scope,updated_by)
    VALUES(p_agency_id,'adjuster','assigned_or_created',principal_id),
      (p_agency_id,'assistant','assigned_or_created',principal_id);
  INSERT INTO public.agency_role_capabilities(agency_id,role,capabilities,updated_by)
    VALUES
      (p_agency_id,'adjuster',ARRAY['clients.read','clients.write','claims.read','claims.write','claims.assign','tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write','documents.read','documents.write','documents.extract','approvals.read','approvals.write','activity.read'],principal_id),
      (p_agency_id,'assistant',ARRAY['clients.read','clients.write','claims.read','claims.write','tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write','documents.read','documents.write','approvals.read','approvals.write','activity.read'],principal_id),
      (p_agency_id,'accounting',ARRAY['clients.read'],principal_id);
  INSERT INTO public.agency_ai_policies(agency_id,settings,updated_by)
    VALUES(p_agency_id,'{}'::jsonb,principal_id);
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
    VALUES(gen_random_uuid(),p_agency_id,principal_id,'agency.created','agency',p_agency_id,'success',
      '{"source":"verified_staff_onboarding"}'::jsonb,p_request_id);

  RETURN QUERY SELECT p_agency_id,normalized_name,p_membership_id,'agency_admin'::text,true;
END
$$;

REVOKE ALL ON FUNCTION app_provision_first_agency(bytea,uuid,uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_provision_first_agency(bytea,uuid,uuid,uuid,text,text) TO ocs_app;

COMMIT;
