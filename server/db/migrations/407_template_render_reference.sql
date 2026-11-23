BEGIN;
CREATE FUNCTION public.app_template_render_reference(p_member uuid,p_role text,p_draft uuid,p_version integer)
RETURNS TABLE(state text,render_mode text,binding_id uuid,binding_sha256 text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE parent record; item record;
BEGIN
 IF NOT public.app_lock_template_source_asset_authority(p_member,p_role) THEN RETURN QUERY SELECT 'denied'::text,NULL::text,NULL::uuid,NULL::text;RETURN;END IF;
 IF p_draft IS NULL OR p_version IS NULL OR p_version<1 THEN RAISE EXCEPTION 'explicit template version required' USING ERRCODE='22023';END IF;
 SELECT d.version,d.status,d.render_mode,d.source_binding_id,d.field_mappings INTO parent FROM public.agency_document_template_drafts d WHERE d.agency_id=public.app_current_agency() AND d.id=p_draft FOR SHARE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::text,NULL::uuid,NULL::text;RETURN;END IF;
 IF parent.version<>p_version OR parent.status<>'draft' THEN RETURN QUERY SELECT 'stale'::text,NULL::text,NULL::uuid,NULL::text;RETURN;END IF;
 IF parent.render_mode='text-v1' AND parent.source_binding_id IS NULL THEN RETURN QUERY SELECT 'eligible'::text,'text-v1'::text,NULL::uuid,NULL::text;RETURN;END IF;
 SELECT * INTO item FROM public.template_source_bindings b WHERE b.agency_id=public.app_current_agency() AND b.draft_id=p_draft AND b.template_version=p_version AND b.id=parent.source_binding_id;
 IF NOT FOUND OR item.field_mappings IS DISTINCT FROM parent.field_mappings OR item.binding_sha256<>encode(sha256(convert_to(jsonb_build_object('reference',item.reference,'mappings',item.field_mappings)::text,'UTF8')),'hex') THEN RETURN QUERY SELECT 'stale'::text,NULL::text,NULL::uuid,NULL::text;RETURN;END IF;
 RETURN QUERY SELECT 'eligible'::text,parent.render_mode,item.id,item.binding_sha256::text;
END $$;
ALTER FUNCTION public.app_template_render_reference(uuid,text,uuid,integer) OWNER TO ocs_template_binding_transition;
REVOKE ALL ON FUNCTION public.app_template_render_reference(uuid,text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_template_render_reference(uuid,text,uuid,integer) TO ocs_app;
COMMIT;
