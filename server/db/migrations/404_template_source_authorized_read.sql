BEGIN;
-- Internal exact-source consumption. No application table privileges on scanner
-- evidence and no mutations of immutable intake, nonce, AV or profile snapshots.
GRANT SELECT ON template_source_profile_inventories TO ocs_scanner_transition;
GRANT SELECT(agency_id,id,version,status),UPDATE(version) ON agency_document_template_drafts TO ocs_scanner_transition;
GRANT EXECUTE ON FUNCTION public.app_lock_template_source_asset_authority(uuid,text) TO ocs_scanner_transition;
CREATE FUNCTION public.app_read_template_source_profile(
 p_member uuid,p_role text,p_draft uuid,p_template_version integer,p_asset uuid,
 p_source_template_version integer,p_source_version integer,p_sha text,p_profile text,
 p_inspector text,p_inventory_sha text
) RETURNS TABLE(state text,asset_id uuid,source_template_version integer,storage_key text,byte_size integer,inventory_sha256 text,inventory jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE parent record; item record; verdict text;
BEGIN
 IF NOT public.app_lock_template_source_asset_authority(p_member,p_role)
 THEN RAISE EXCEPTION 'source read authority unavailable' USING ERRCODE='42501'; END IF;
 IF p_draft IS NULL OR p_asset IS NULL OR p_template_version IS NULL OR p_template_version<1
 OR p_source_template_version IS NULL OR p_source_template_version<1 OR p_source_version IS NULL OR p_source_version<1
 OR p_sha IS NULL OR p_sha!~'^[a-f0-9]{64}$' OR p_profile IS DISTINCT FROM 'acroform-text-v1'
 OR p_inspector IS DISTINCT FROM 'acroform-inspector-v1'
 OR (p_inventory_sha IS NOT NULL AND p_inventory_sha!~'^[a-f0-9]{64}$') THEN
  RAISE EXCEPTION 'source read references invalid' USING ERRCODE='22023'; END IF;
 SELECT d.version,d.status INTO parent FROM public.agency_document_template_drafts d
 WHERE d.agency_id=public.app_current_agency() AND d.id=p_draft FOR SHARE OF d;
 IF NOT FOUND THEN verdict:='not_found';
 ELSIF parent.status<>'draft' OR parent.version<>p_template_version OR p_source_template_version>parent.version THEN verdict:='stale';
 ELSE
  SELECT s.*,a.outcome AS av_outcome,a.source_version AS av_version,a.content_sha256 AS av_sha,a.byte_size AS av_size,a.renderer_profile AS av_profile,a.attested_at,
   sj.status AS av_job_status,pj.status AS profile_job_status,i.source_version AS inspected_version,i.content_sha256 AS inspected_sha,i.byte_size AS inspected_size,i.renderer_profile AS inspected_profile,i.inspector_version,i.av_attested_at,i.inventory_sha256,i.inventory
  INTO item FROM public.document_template_source_assets s
  LEFT JOIN public.template_source_scan_attestations a ON a.agency_id=s.agency_id AND a.asset_id=s.id
  LEFT JOIN public.template_source_scan_jobs sj ON sj.agency_id=s.agency_id AND sj.asset_id=s.id
  LEFT JOIN public.template_source_profile_jobs pj ON pj.agency_id=s.agency_id AND pj.asset_id=s.id
  LEFT JOIN public.template_source_profile_inventories i ON i.agency_id=s.agency_id AND i.asset_id=s.id
  WHERE s.agency_id=public.app_current_agency() AND s.id=p_asset AND s.template_draft_id=p_draft;
  IF NOT FOUND THEN verdict:='not_found';
  ELSIF item.template_version<>p_source_template_version OR item.source_version<>p_source_version OR item.content_sha256<>p_sha OR item.renderer_profile<>p_profile THEN verdict:='stale';
  ELSIF item.av_outcome IS DISTINCT FROM 'clean' OR item.av_job_status IS DISTINCT FROM 'clean' OR item.profile_job_status IS DISTINCT FROM 'accepted'
   OR item.av_version IS DISTINCT FROM item.source_version OR item.av_sha IS DISTINCT FROM item.content_sha256 OR item.av_size IS DISTINCT FROM item.byte_size OR item.av_profile IS DISTINCT FROM item.renderer_profile
   OR item.inspected_version IS DISTINCT FROM item.source_version OR item.inspected_sha IS DISTINCT FROM item.content_sha256 OR item.inspected_size IS DISTINCT FROM item.byte_size OR item.inspected_profile IS DISTINCT FROM item.renderer_profile
   OR item.av_attested_at IS DISTINCT FROM item.attested_at OR item.inventory IS NULL
   OR NOT public.app_template_source_inventory_is_safe(item.id,item.source_version,item.content_sha256,item.renderer_profile,item.inventory)
   OR item.inventory_sha256 IS DISTINCT FROM encode(sha256(convert_to(item.inventory::text,'UTF8')),'hex') THEN verdict:='not_clean';
  ELSIF item.inspector_version IS DISTINCT FROM p_inspector OR (p_inventory_sha IS NOT NULL AND item.inventory_sha256<>p_inventory_sha) THEN verdict:='stale';
  ELSE
   RETURN QUERY SELECT 'eligible'::text,item.id,item.template_version,item.storage_key,item.byte_size,item.inventory_sha256::text,item.inventory;RETURN;
  END IF;
 END IF;
 RETURN QUERY SELECT verdict,NULL::uuid,NULL::integer,NULL::text,NULL::integer,NULL::text,NULL::jsonb;
END $$;
ALTER FUNCTION public.app_read_template_source_profile(uuid,text,uuid,integer,uuid,integer,integer,text,text,text,text) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.app_read_template_source_profile(uuid,text,uuid,integer,uuid,integer,integer,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_read_template_source_profile(uuid,text,uuid,integer,uuid,integer,integer,text,text,text,text) TO ocs_app;
COMMIT;
