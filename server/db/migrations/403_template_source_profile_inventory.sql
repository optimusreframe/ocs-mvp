BEGIN;
-- Profile evidence is separate from immutable intake and AV attestation.
CREATE TABLE template_source_profile_jobs (
 agency_id uuid NOT NULL,
 asset_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','accepted','rejected','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 lease_token uuid,
 lease_until timestamptz,
 retry_after timestamptz,
 PRIMARY KEY(agency_id,asset_id),
 FOREIGN KEY(agency_id,asset_id) REFERENCES template_source_scan_attestations(agency_id,asset_id),
 CHECK((status='leased')=(lease_token IS NOT NULL AND lease_until IS NOT NULL)),
 CHECK(status='leased' OR (lease_token IS NULL AND lease_until IS NULL))
);
CREATE FUNCTION public.app_template_source_inventory_is_safe(p_asset uuid,p_version integer,p_sha text,p_profile text,p_inventory jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE field jsonb; names text[]:=ARRAY[]::text[]; widgets integer:=0;
BEGIN
 IF p_inventory IS NULL OR jsonb_typeof(p_inventory)<>'object' OR octet_length(p_inventory::text)>65536
 OR p_inventory-ARRAY['profile','source','pages','fields']<>'{}'::jsonb
 OR NOT (p_inventory ?& ARRAY['profile','source','pages','fields'])
 OR p_inventory->>'profile' IS DISTINCT FROM p_profile
 OR p_inventory->'source' IS DISTINCT FROM jsonb_build_object('id',p_asset::text,'version',p_version,'sha256',p_sha)
 OR jsonb_typeof(p_inventory->'pages')<>'number' OR (p_inventory->>'pages')!~'^[1-9][0-9]?$'
 OR (p_inventory->>'pages')::integer>20 OR jsonb_typeof(p_inventory->'fields')<>'array' THEN RETURN false; END IF;
 IF jsonb_array_length(p_inventory->'fields') NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;
 FOR field IN SELECT value FROM jsonb_array_elements(p_inventory->'fields') LOOP
  IF jsonb_typeof(field)<>'object' THEN RETURN false; END IF;
  IF field-ARRAY['name','type','required','maxLength','widgets']<>'{}'::jsonb
  OR NOT (field ?& ARRAY['name','type','required','maxLength','widgets'])
  OR jsonb_typeof(field->'name')<>'string' OR char_length(field->>'name') NOT BETWEEN 1 AND 120
  OR (field->>'name')~'[[:cntrl:]]|^[[:space:]]|[[:space:]]$'
  OR lower(field->>'name')=ANY(names) OR field->>'type' IS DISTINCT FROM 'text'
  OR jsonb_typeof(field->'required')<>'boolean'
  OR jsonb_typeof(field->'widgets')<>'number' OR (field->>'widgets')!~'^[1-9][0-9]{0,2}$'
  THEN RETURN false; END IF;
  IF field->'maxLength'<>'null'::jsonb AND (jsonb_typeof(field->'maxLength')<>'number'
  OR (field->>'maxLength')!~'^[1-9][0-9]{0,9}$' OR (field->>'maxLength')::numeric>2147483647) THEN RETURN false; END IF;
  widgets:=widgets+(field->>'widgets')::integer;IF widgets>100 THEN RETURN false; END IF;
  names:=array_append(names,lower(field->>'name'));
 END LOOP;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.app_template_source_inventory_is_safe(uuid,integer,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_template_source_inventory_is_safe(uuid,integer,text,text,jsonb) TO ocs_scanner_transition;

CREATE TABLE template_source_profile_inventories (
 agency_id uuid NOT NULL,
 asset_id uuid NOT NULL,
 source_version integer NOT NULL CHECK(source_version>0),
 content_sha256 char(64) NOT NULL CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 8 AND 2097152),
 renderer_profile text NOT NULL CHECK(renderer_profile='acroform-text-v1'),
 inspector_version text NOT NULL CHECK(inspector_version='acroform-inspector-v1'),
 av_attested_at timestamptz NOT NULL,
 inventory jsonb NOT NULL,
 inventory_sha256 char(64) NOT NULL CHECK(inventory_sha256=encode(sha256(convert_to(inventory::text,'UTF8')),'hex')),
 inspector_login name NOT NULL,
 inspected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,asset_id),
 FOREIGN KEY(agency_id,asset_id) REFERENCES template_source_scan_attestations(agency_id,asset_id),
 CHECK(public.app_template_source_inventory_is_safe(asset_id,source_version,content_sha256,renderer_profile,inventory))
);
ALTER TABLE template_source_profile_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_source_profile_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY source_profile_jobs_tenant ON template_source_profile_jobs USING(agency_id=app_current_agency());
ALTER TABLE template_source_profile_inventories ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_source_profile_inventories FORCE ROW LEVEL SECURITY;
CREATE POLICY source_profile_inventories_tenant ON template_source_profile_inventories USING(agency_id=app_current_agency());
REVOKE ALL ON template_source_profile_jobs,template_source_profile_inventories FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT ON template_source_scan_attestations TO ocs_scanner_transition;
GRANT SELECT,INSERT,UPDATE ON template_source_profile_jobs TO ocs_scanner_transition;
GRANT INSERT ON template_source_profile_inventories TO ocs_scanner_transition;
CREATE TRIGGER template_source_profile_inventory_immutable BEFORE UPDATE OR DELETE ON template_source_profile_inventories
 FOR EACH ROW EXECUTE FUNCTION public.guard_template_source_scan_attestation();
CREATE FUNCTION public.enqueue_template_source_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.outcome='clean' THEN INSERT INTO public.template_source_profile_jobs(agency_id,asset_id) VALUES(NEW.agency_id,NEW.asset_id); END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION public.enqueue_template_source_profile() OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.enqueue_template_source_profile() FROM PUBLIC;
CREATE TRIGGER template_source_profile_enqueue AFTER INSERT ON template_source_scan_attestations
 FOR EACH ROW EXECUTE FUNCTION public.enqueue_template_source_profile();
INSERT INTO template_source_profile_jobs(agency_id,asset_id) SELECT agency_id,asset_id FROM template_source_scan_attestations WHERE outcome='clean';

CREATE FUNCTION public.app_lease_template_source_profile(p_agency uuid,p_asset uuid,p_seconds integer)
RETURNS TABLE(asset_id uuid,source_version integer,content_sha256 text,byte_size integer,renderer_profile text,storage_key text,lease_token uuid,attempt integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; exhausted record;
BEGIN
 PERFORM public.app_lock_template_source_scanner(p_agency);
 IF p_seconds IS NULL OR p_seconds<30 OR p_seconds>900 THEN RAISE EXCEPTION 'source profile lease invalid' USING ERRCODE='22023'; END IF;
 FOR exhausted IN UPDATE public.template_source_profile_jobs j SET status='failed',lease_token=NULL,lease_until=NULL,retry_after=NULL
 WHERE j.agency_id=p_agency AND (p_asset IS NULL OR j.asset_id=p_asset) AND j.status='leased' AND j.attempts=5 AND j.lease_until<=clock_timestamp() RETURNING j.asset_id LOOP
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),p_agency,'00000000-0000-4000-8000-000000000018','agency.document_template_source.profile_failed','document_template_source_asset',exhausted.asset_id,'failure','{}',gen_random_uuid()::text);
 END LOOP;
 SELECT j.asset_id INTO item FROM public.template_source_profile_jobs j
 JOIN public.document_template_source_assets s ON s.agency_id=j.agency_id AND s.id=j.asset_id
 JOIN public.template_source_scan_attestations a ON a.agency_id=s.agency_id AND a.asset_id=s.id
 WHERE j.agency_id=p_agency AND (p_asset IS NULL OR j.asset_id=p_asset) AND j.attempts<5
 AND a.outcome='clean' AND a.source_version=s.source_version AND a.content_sha256=s.content_sha256 AND a.byte_size=s.byte_size AND a.renderer_profile=s.renderer_profile
 AND ((j.status='queued' AND (j.retry_after IS NULL OR j.retry_after<=clock_timestamp())) OR (j.status='leased' AND j.lease_until<=clock_timestamp()))
 ORDER BY j.asset_id FOR UPDATE OF j SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE public.template_source_profile_jobs j SET status='leased',attempts=j.attempts+1,lease_token=gen_random_uuid(),lease_until=clock_timestamp()+make_interval(secs=>p_seconds),retry_after=NULL WHERE j.agency_id=p_agency AND j.asset_id=item.asset_id;
 RETURN QUERY SELECT s.id,s.source_version,s.content_sha256::text,s.byte_size,s.renderer_profile,s.storage_key,j.lease_token,j.attempts
 FROM public.document_template_source_assets s JOIN public.template_source_profile_jobs j ON j.agency_id=s.agency_id AND j.asset_id=s.id WHERE s.agency_id=p_agency AND s.id=item.asset_id;
END $$;
ALTER FUNCTION public.app_lease_template_source_profile(uuid,uuid,integer) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.app_lease_template_source_profile(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lease_template_source_profile(uuid,uuid,integer) TO ocs_scanner;

CREATE FUNCTION public.app_finish_template_source_profile(p_agency uuid,p_asset uuid,p_token uuid,p_version integer,p_sha text,p_outcome text,p_inventory jsonb)
RETURNS TABLE(status text,retry_after_seconds integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; delay integer; final_status text;
BEGIN
 PERFORM public.app_lock_template_source_scanner(p_agency);
 IF p_asset IS NULL OR p_token IS NULL OR p_version IS NULL OR p_version<1 OR p_sha IS NULL OR p_sha!~'^[a-f0-9]{64}$'
 OR p_outcome IS NULL OR p_outcome NOT IN ('accepted','rejected','unavailable') OR (p_outcome<>'accepted' AND p_inventory IS NOT NULL)
 THEN RAISE EXCEPTION 'source profile outcome invalid' USING ERRCODE='22023'; END IF;
 SELECT j.*,s.source_version,s.content_sha256,s.byte_size,s.renderer_profile,a.outcome AS av_outcome,a.attested_at,a.source_version AS av_version,a.content_sha256 AS av_sha,a.byte_size AS av_size,a.renderer_profile AS av_profile INTO item
 FROM public.template_source_profile_jobs j JOIN public.document_template_source_assets s ON s.agency_id=j.agency_id AND s.id=j.asset_id
 JOIN public.template_source_scan_attestations a ON a.agency_id=s.agency_id AND a.asset_id=s.id
 WHERE j.agency_id=p_agency AND j.asset_id=p_asset FOR UPDATE OF j;
 IF NOT FOUND OR item.status<>'leased' OR item.lease_token IS DISTINCT FROM p_token OR item.lease_until<=clock_timestamp()
 OR item.source_version<>p_version OR item.content_sha256<>p_sha OR item.av_outcome<>'clean' OR item.av_version<>p_version OR item.av_sha<>p_sha OR item.av_size<>item.byte_size OR item.av_profile<>item.renderer_profile THEN
  RETURN QUERY SELECT 'lease_lost'::text,NULL::integer;RETURN;
 END IF;
 IF p_outcome='accepted' AND NOT public.app_template_source_inventory_is_safe(p_asset,p_version,p_sha,item.renderer_profile,p_inventory)
 THEN RAISE EXCEPTION 'source profile inventory invalid' USING ERRCODE='22023'; END IF;
 final_status:=p_outcome;
 IF p_outcome='unavailable' THEN
  IF item.attempts>=5 THEN final_status:='failed';ELSE final_status:='queued';delay:=least(3600,15*(2^least(item.attempts-1,8)))::integer;END IF;
 ELSIF p_outcome='accepted' THEN
  INSERT INTO public.template_source_profile_inventories(agency_id,asset_id,source_version,content_sha256,byte_size,renderer_profile,inspector_version,av_attested_at,inventory,inventory_sha256,inspector_login)
  VALUES(p_agency,p_asset,item.source_version,item.content_sha256,item.byte_size,item.renderer_profile,'acroform-inspector-v1',item.attested_at,p_inventory,encode(sha256(convert_to(p_inventory::text,'UTF8')),'hex'),session_user);
 END IF;
 UPDATE public.template_source_profile_jobs j SET status=final_status,lease_token=NULL,lease_until=NULL,retry_after=CASE WHEN delay IS NOT NULL THEN clock_timestamp()+make_interval(secs=>delay) END WHERE j.agency_id=p_agency AND j.asset_id=p_asset;
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
 VALUES(gen_random_uuid(),p_agency,'00000000-0000-4000-8000-000000000018',CASE final_status WHEN 'accepted' THEN 'agency.document_template_source.profile_accepted' WHEN 'rejected' THEN 'agency.document_template_source.profile_rejected' WHEN 'queued' THEN 'agency.document_template_source.profile_unavailable' ELSE 'agency.document_template_source.profile_failed' END,'document_template_source_asset',p_asset,CASE WHEN final_status IN ('accepted','rejected') THEN 'success' ELSE 'failure' END,'{}',gen_random_uuid()::text);
 RETURN QUERY SELECT CASE WHEN final_status='queued' THEN 'unavailable' ELSE final_status END,delay;
END $$;
ALTER FUNCTION public.app_finish_template_source_profile(uuid,uuid,uuid,integer,text,text,jsonb) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.app_finish_template_source_profile(uuid,uuid,uuid,integer,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_finish_template_source_profile(uuid,uuid,uuid,integer,text,text,jsonb) TO ocs_scanner;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_template_source_profile;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type=ANY(ARRAY['agency.document_template_source.profile_accepted','agency.document_template_source.profile_rejected','agency.document_template_source.profile_unavailable','agency.document_template_source.profile_failed']) OR public.ocs_audit_type_before_template_source_profile(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_template_source_profile;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type=ANY(ARRAY['agency.document_template_source.profile_accepted','agency.document_template_source.profile_rejected','agency.document_template_source.profile_unavailable','agency.document_template_source.profile_failed']) THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_template_source_profile(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_template_source_profile;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type=ANY(ARRAY['agency.document_template_source.profile_accepted','agency.document_template_source.profile_rejected','agency.document_template_source.profile_unavailable','agency.document_template_source.profile_failed']) THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_template_source_profile(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_template_source_profile(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_template_source_profile(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_template_source_profile(text,jsonb) FROM PUBLIC;
COMMIT;
