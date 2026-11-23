BEGIN;
-- SELECT ... FOR SHARE under recipient RLS would also require its owner-only
-- UPDATE policy. This boolean lock function is scoped explicitly before any
-- privileged row lock, and never returns configuration or membership data.
CREATE FUNCTION public.app_lock_staff_shared_view_read(p_view_id uuid,p_entity text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE current_agency uuid:=public.app_current_agency();current_actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;publication record;member_role text;capability text;
BEGIN
 IF current_agency IS NULL OR current_actor IS NULL OR p_entity NOT IN ('claim','client') THEN RETURN false; END IF;
 capability:=CASE p_entity WHEN 'claim' THEN 'claims.read' ELSE 'clients.read' END;
 SELECT v.owner_membership_id,v.owner_actor_id INTO publication FROM public.staff_shared_views v
 WHERE v.agency_id=current_agency AND v.id=p_view_id AND v.entity_type=p_entity AND v.status='active'
  AND public.ocs_staff_shared_view_member_active(v.agency_id,v.owner_membership_id,v.owner_actor_id,v.entity_type)
  AND(v.owner_actor_id=current_actor OR EXISTS(SELECT 1 FROM public.staff_shared_view_grants g
   WHERE g.agency_id=v.agency_id AND g.view_id=v.id AND g.status='active' AND g.recipient_actor_id=current_actor
    AND public.ocs_staff_shared_view_member_active(g.agency_id,g.recipient_membership_id,g.recipient_actor_id,g.entity_type)))
 FOR SHARE OF v;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT m.role INTO member_role FROM public.memberships m JOIN public.agencies a ON a.id=m.agency_id
  JOIN public.auth_principals p ON p.id=m.user_id
 WHERE m.agency_id=current_agency AND m.id=publication.owner_membership_id AND m.user_id=publication.owner_actor_id
  AND m.status='active' AND a.status='active' AND p.status='active' AND m.role IN ('agency_admin','adjuster','assistant','accounting')
 FOR SHARE OF m,a,p;
 IF NOT FOUND THEN RETURN false; END IF;
 IF member_role<>'agency_admin' THEN
  PERFORM 1 FROM public.agency_role_capabilities rc WHERE rc.agency_id=current_agency AND rc.role=member_role AND capability=ANY(rc.capabilities) FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 IF publication.owner_actor_id=current_actor THEN RETURN true; END IF;
 SELECT m.role INTO member_role FROM public.staff_shared_view_grants g
 JOIN public.memberships m ON m.agency_id=g.agency_id AND m.id=g.recipient_membership_id AND m.user_id=g.recipient_actor_id
 JOIN public.auth_principals p ON p.id=m.user_id
 WHERE g.agency_id=current_agency AND g.view_id=p_view_id AND g.entity_type=p_entity AND g.status='active' AND g.recipient_actor_id=current_actor
  AND m.status='active' AND p.status='active' AND m.role IN ('agency_admin','adjuster','assistant','accounting')
 FOR SHARE OF g,m,p;
 IF NOT FOUND THEN RETURN false; END IF;
 IF member_role<>'agency_admin' THEN
  PERFORM 1 FROM public.agency_role_capabilities rc WHERE rc.agency_id=current_agency AND rc.role=member_role AND capability=ANY(rc.capabilities) FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.app_lock_staff_shared_view_read(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lock_staff_shared_view_read(uuid,text) TO ocs_app;
COMMIT;
