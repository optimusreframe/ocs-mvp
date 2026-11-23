BEGIN;
-- View names, searches, client filters, columns and nonce material never enter
-- the audit payload. Identity/action/time remain in the audit envelope.
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_staff_view;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type IN ('staff_claim_view.created','staff_claim_view.updated','staff_claim_view.deleted')
   OR public.ocs_audit_type_before_staff_view(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_staff_view;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN ('staff_claim_view.created','staff_claim_view.updated','staff_claim_view.deleted')
   THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_staff_view(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_staff_view;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN ('staff_claim_view.created','staff_claim_view.updated','staff_claim_view.deleted')
   THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_staff_view(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_staff_view(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_staff_view(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_staff_view(text,jsonb) FROM PUBLIC;
-- Lock only the current actor's own active Staff membership. Return no PII.
CREATE FUNCTION public.app_lock_personal_claim_view_member(p_membership_id uuid,p_role text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_role NOT IN ('agency_admin','adjuster','assistant','accounting') THEN RETURN false; END IF;
 PERFORM m.id FROM public.memberships m
 JOIN public.agencies a ON a.id=m.agency_id AND a.status='active'
 JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active'
 WHERE m.agency_id=public.app_current_agency() AND m.id=p_membership_id
   AND m.user_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
   AND m.role=p_role AND m.status='active'
 FOR SHARE OF m,a,p;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.app_lock_personal_claim_view_member(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lock_personal_claim_view_member(uuid,text) TO ocs_app;
COMMIT;
