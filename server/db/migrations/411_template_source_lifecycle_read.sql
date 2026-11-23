BEGIN;
CREATE FUNCTION public.app_read_template_source_lifecycle(p_member uuid,p_role text,p_draft uuid,p_template_version integer,p_asset uuid,p_source_template_version integer,p_source_version integer,p_sha text,p_profile text,p_inspector text)
RETURNS TABLE(state text,scan_state text,scan_retry integer,scan_lease_expired boolean,profile_state text,profile_retry integer,profile_lease_expired boolean,review_eligible boolean,inventory_sha256 text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE parent record; asset record; av record; inspected record; att record; proof record;
 av_exists boolean; profile_exists boolean; av_ok boolean; att_matches boolean;
 av_state text; p_state text; av_retry integer; p_retry integer; av_expired boolean:=false; p_expired boolean:=false; observed_at timestamptz;
BEGIN
 IF NOT public.app_lock_template_source_asset_authority(p_member,p_role) THEN RAISE EXCEPTION 'source lifecycle authority unavailable' USING ERRCODE='42501';END IF;
 IF p_draft IS NULL OR p_asset IS NULL OR p_template_version IS NULL OR p_template_version<1 OR p_source_template_version IS NULL OR p_source_template_version<1 OR p_source_version IS NULL OR p_source_version<1 OR p_sha IS NULL OR p_sha!~'^[a-f0-9]{64}$' OR p_profile IS DISTINCT FROM 'acroform-text-v1' OR p_inspector IS DISTINCT FROM 'acroform-inspector-v1' THEN RAISE EXCEPTION 'source lifecycle reference invalid' USING ERRCODE='22023';END IF;
 SELECT d.version,d.status INTO parent FROM public.agency_document_template_drafts d WHERE d.agency_id=public.app_current_agency() AND d.id=p_draft FOR SHARE OF d;
 IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::text,NULL::integer,NULL::boolean,NULL::text,NULL::integer,NULL::boolean,NULL::boolean,NULL::text;RETURN;END IF;
 IF parent.status<>'draft' OR parent.version<>p_template_version OR p_source_template_version>parent.version THEN RETURN QUERY SELECT 'stale'::text,NULL::text,NULL::integer,NULL::boolean,NULL::text,NULL::integer,NULL::boolean,NULL::boolean,NULL::text;RETURN;END IF;
 SELECT s.id,s.template_version,s.source_version,s.content_sha256,s.byte_size,s.renderer_profile INTO asset FROM public.document_template_source_assets s WHERE s.agency_id=public.app_current_agency() AND s.id=p_asset AND s.template_draft_id=p_draft;
 IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::text,NULL::integer,NULL::boolean,NULL::text,NULL::integer,NULL::boolean,NULL::boolean,NULL::text;RETURN;END IF;
 IF asset.template_version<>p_source_template_version OR asset.source_version<>p_source_version OR asset.content_sha256<>p_sha OR asset.renderer_profile<>p_profile THEN RETURN QUERY SELECT 'stale'::text,NULL::text,NULL::integer,NULL::boolean,NULL::text,NULL::integer,NULL::boolean,NULL::boolean,NULL::text;RETURN;END IF;
 -- Stable job snapshot in the same order as stage progression. Immutable evidence
 -- needs no mutable lock; parent and authority remain held until caller COMMIT.
 SELECT j.status,j.retry_after,j.lease_until INTO av FROM public.template_source_scan_jobs j WHERE j.agency_id=public.app_current_agency() AND j.asset_id=p_asset FOR SHARE OF j;av_exists:=FOUND;
 SELECT j.status,j.retry_after,j.lease_until INTO inspected FROM public.template_source_profile_jobs j WHERE j.agency_id=public.app_current_agency() AND j.asset_id=p_asset FOR SHARE OF j;profile_exists:=FOUND;
 observed_at:=clock_timestamp();
 SELECT a.outcome,a.source_version,a.content_sha256,a.byte_size,a.renderer_profile INTO att FROM public.template_source_scan_attestations a WHERE a.agency_id=public.app_current_agency() AND a.asset_id=p_asset;
 att_matches:=FOUND AND att.source_version=asset.source_version AND att.content_sha256=asset.content_sha256 AND att.byte_size=asset.byte_size AND att.renderer_profile=asset.renderer_profile;
 av_ok:=av_exists AND av.status='clean' AND att_matches AND att.outcome='clean';
 av_state:=CASE WHEN NOT av_exists THEN 'inconsistent' ELSE av.status END;
 IF av_state IN ('clean','rejected') AND NOT COALESCE(att_matches AND att.outcome=av_state,false) THEN av_state:='inconsistent';END IF;
 IF av_state IN ('queued','leased','failed') AND att.outcome IS NOT NULL THEN av_state:='inconsistent';END IF;
 IF av_state='queued' AND av.retry_after IS NOT NULL THEN av_retry:=least(3600,greatest(0,ceil(extract(epoch FROM av.retry_after-observed_at))))::integer;END IF;
 av_expired:=av_state='leased' AND av.lease_until<=observed_at;
 p_state:=CASE WHEN NOT COALESCE(av_ok,false) THEN 'blocked' WHEN NOT profile_exists THEN 'inconsistent' ELSE inspected.status END;
 IF p_state='queued' AND inspected.retry_after IS NOT NULL THEN p_retry:=least(3600,greatest(0,ceil(extract(epoch FROM inspected.retry_after-observed_at))))::integer;END IF;
 p_expired:=p_state='leased' AND inspected.lease_until<=observed_at;
 -- One definition of metadata eligibility; never read the private object here.
 SELECT r.state,r.inventory_sha256 INTO proof FROM public.app_read_template_source_profile(p_member,p_role,p_draft,p_template_version,p_asset,p_source_template_version,p_source_version,p_sha,p_profile,p_inspector,NULL) r;
 IF proof.state='eligible' THEN
  RETURN QUERY SELECT 'current'::text,'clean'::text,NULL::integer,false,'accepted'::text,NULL::integer,false,true,proof.inventory_sha256::text;RETURN;
 END IF;
 IF proof.state IN ('not_found','stale') THEN RETURN QUERY SELECT proof.state::text,NULL::text,NULL::integer,NULL::boolean,NULL::text,NULL::integer,NULL::boolean,NULL::boolean,NULL::text;RETURN;END IF;
 IF p_state='accepted' THEN p_state:='inconsistent';p_retry:=NULL;p_expired:=false;END IF;
 RETURN QUERY SELECT 'current'::text,av_state,av_retry,COALESCE(av_expired,false),p_state,p_retry,COALESCE(p_expired,false),false,NULL::text;
END $$;
ALTER FUNCTION public.app_read_template_source_lifecycle(uuid,text,uuid,integer,uuid,integer,integer,text,text,text) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.app_read_template_source_lifecycle(uuid,text,uuid,integer,uuid,integer,integer,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_read_template_source_lifecycle(uuid,text,uuid,integer,uuid,integer,integer,text,text,text) TO ocs_app;
COMMIT;
