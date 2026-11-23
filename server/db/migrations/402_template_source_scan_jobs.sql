BEGIN;
-- Source identity, nonce, quarantine state and bytes remain append-only. Scanner
-- evidence lives separately and does not yet authorize the renderer.
CREATE TABLE template_source_scan_jobs (
 agency_id uuid NOT NULL,
 asset_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','clean','rejected','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 lease_token uuid,
 lease_until timestamptz,
 retry_after timestamptz,
 PRIMARY KEY(agency_id,asset_id),
 FOREIGN KEY(agency_id,asset_id) REFERENCES document_template_source_assets(agency_id,id),
 CHECK((status='leased')=(lease_token IS NOT NULL AND lease_until IS NOT NULL)),
 CHECK(status='leased' OR (lease_token IS NULL AND lease_until IS NULL))
);
CREATE TABLE template_source_scan_attestations (
 agency_id uuid NOT NULL,
 asset_id uuid NOT NULL,
 source_version integer NOT NULL CHECK(source_version>0),
 content_sha256 char(64) NOT NULL CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 8 AND 2097152),
 renderer_profile text NOT NULL CHECK(renderer_profile='acroform-text-v1'),
 outcome text NOT NULL CHECK(outcome IN ('clean','rejected')),
 attempt integer NOT NULL CHECK(attempt BETWEEN 1 AND 5),
 scanner_login name NOT NULL,
 attested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,asset_id),
 FOREIGN KEY(agency_id,asset_id) REFERENCES document_template_source_assets(agency_id,id)
);
ALTER TABLE template_source_scan_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_source_scan_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY source_scan_jobs_tenant ON template_source_scan_jobs USING(agency_id=app_current_agency());
ALTER TABLE template_source_scan_attestations ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_source_scan_attestations FORCE ROW LEVEL SECURITY;
CREATE POLICY source_scan_attestations_tenant ON template_source_scan_attestations USING(agency_id=app_current_agency());
REVOKE ALL ON template_source_scan_jobs,template_source_scan_attestations FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT ON document_template_source_assets TO ocs_scanner_transition;
GRANT SELECT,INSERT,UPDATE ON template_source_scan_jobs TO ocs_scanner_transition;
GRANT INSERT ON template_source_scan_attestations TO ocs_scanner_transition;

CREATE FUNCTION public.enqueue_template_source_scan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 INSERT INTO public.template_source_scan_jobs(agency_id,asset_id) VALUES(NEW.agency_id,NEW.id);
 RETURN NEW;
END $$;
ALTER FUNCTION public.enqueue_template_source_scan() OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.enqueue_template_source_scan() FROM PUBLIC;
CREATE TRIGGER template_source_scan_enqueue AFTER INSERT ON document_template_source_assets
 FOR EACH ROW EXECUTE FUNCTION public.enqueue_template_source_scan();
-- Existing immutable source assets enter exactly the same pending queue.
INSERT INTO template_source_scan_jobs(agency_id,asset_id) SELECT agency_id,id FROM document_template_source_assets;

CREATE FUNCTION public.guard_template_source_scan_attestation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 RAISE EXCEPTION 'source scan attestation is immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER template_source_scan_attestation_immutable BEFORE UPDATE OR DELETE ON template_source_scan_attestations
 FOR EACH ROW EXECUTE FUNCTION public.guard_template_source_scan_attestation();
REVOKE ALL ON FUNCTION public.guard_template_source_scan_attestation() FROM PUBLIC;

CREATE FUNCTION public.app_lock_template_source_scanner(p_agency uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF (session_user<>'ocs_scanner' AND current_setting('role',true) IS DISTINCT FROM 'ocs_scanner')
 OR p_agency IS DISTINCT FROM public.app_current_agency()
 OR current_setting('ocs.actor_id',true) IS DISTINCT FROM '00000000-0000-4000-8000-000000000018'
 THEN RAISE EXCEPTION 'source scanner identity denied' USING ERRCODE='42501'; END IF;
 PERFORM i.agency_id FROM public.document_scan_worker_identities i
 JOIN public.agencies a ON a.id=i.agency_id AND a.status='active'
 WHERE i.agency_id=p_agency AND i.db_role=session_user AND i.status='active'
 AND i.worker_actor_id='00000000-0000-4000-8000-000000000018' FOR SHARE OF i,a;
 IF NOT FOUND THEN RAISE EXCEPTION 'source scanner identity inactive' USING ERRCODE='42501'; END IF;
 RETURN true;
END $$;
-- The no-login transition owner already reads agencies for document scanner policy.
GRANT SELECT(id,status),UPDATE(status) ON agencies TO ocs_scanner_transition;
ALTER FUNCTION public.app_lock_template_source_scanner(uuid) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.app_lock_template_source_scanner(uuid) FROM PUBLIC;

CREATE FUNCTION public.app_lease_template_source_scan(p_agency uuid,p_asset uuid,p_seconds integer)
RETURNS TABLE(asset_id uuid,source_version integer,content_sha256 text,byte_size integer,renderer_profile text,storage_key text,lease_token uuid,attempt integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; exhausted record;
BEGIN
 PERFORM public.app_lock_template_source_scanner(p_agency);
 IF p_seconds IS NULL OR p_seconds<30 OR p_seconds>900 THEN RAISE EXCEPTION 'source scan lease invalid' USING ERRCODE='22023'; END IF;
 FOR exhausted IN UPDATE public.template_source_scan_jobs j SET status='failed',lease_token=NULL,lease_until=NULL,retry_after=NULL
 WHERE j.agency_id=p_agency AND (p_asset IS NULL OR j.asset_id=p_asset) AND j.status='leased' AND j.attempts=5 AND j.lease_until<=clock_timestamp()
 RETURNING j.asset_id LOOP
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),p_agency,'00000000-0000-4000-8000-000000000018','agency.document_template_source.scan_failed','document_template_source_asset',exhausted.asset_id,'failure','{}',gen_random_uuid()::text);
 END LOOP;
 SELECT j.asset_id INTO item FROM public.template_source_scan_jobs j
 WHERE j.agency_id=p_agency AND (p_asset IS NULL OR j.asset_id=p_asset) AND j.attempts<5
 AND ((j.status='queued' AND (j.retry_after IS NULL OR j.retry_after<=clock_timestamp())) OR (j.status='leased' AND j.lease_until<=clock_timestamp()))
 ORDER BY j.asset_id FOR UPDATE OF j SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE public.template_source_scan_jobs j SET status='leased',attempts=j.attempts+1,lease_token=gen_random_uuid(),lease_until=clock_timestamp()+make_interval(secs=>p_seconds),retry_after=NULL
 WHERE j.agency_id=p_agency AND j.asset_id=item.asset_id;
 RETURN QUERY SELECT s.id,s.source_version,s.content_sha256::text,s.byte_size,s.renderer_profile,s.storage_key,j.lease_token,j.attempts
 FROM public.document_template_source_assets s JOIN public.template_source_scan_jobs j ON j.agency_id=s.agency_id AND j.asset_id=s.id
 WHERE s.agency_id=p_agency AND s.id=item.asset_id;
END $$;
ALTER FUNCTION public.app_lease_template_source_scan(uuid,uuid,integer) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.app_lease_template_source_scan(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lease_template_source_scan(uuid,uuid,integer) TO ocs_scanner;

CREATE FUNCTION public.app_finish_template_source_scan(p_agency uuid,p_asset uuid,p_token uuid,p_version integer,p_sha text,p_outcome text)
RETURNS TABLE(status text,retry_after_seconds integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; delay integer; final_status text;
BEGIN
 PERFORM public.app_lock_template_source_scanner(p_agency);
 IF p_asset IS NULL OR p_token IS NULL OR p_version IS NULL OR p_version<1 OR p_sha IS NULL OR p_sha!~'^[a-f0-9]{64}$'
 OR p_outcome IS NULL OR p_outcome NOT IN ('clean','rejected','unavailable') THEN RAISE EXCEPTION 'source scan outcome invalid' USING ERRCODE='22023'; END IF;
 SELECT j.*,s.source_version,s.content_sha256,s.byte_size,s.renderer_profile INTO item
 FROM public.template_source_scan_jobs j JOIN public.document_template_source_assets s ON s.agency_id=j.agency_id AND s.id=j.asset_id
 WHERE j.agency_id=p_agency AND j.asset_id=p_asset FOR UPDATE OF j;
 IF NOT FOUND OR item.status<>'leased' OR item.lease_token IS DISTINCT FROM p_token OR item.lease_until<=clock_timestamp()
 OR item.source_version<>p_version OR item.content_sha256<>p_sha THEN
  RETURN QUERY SELECT 'lease_lost'::text,NULL::integer; RETURN;
 END IF;
 final_status:=p_outcome;
 IF p_outcome='unavailable' THEN
  IF item.attempts>=5 THEN final_status:='failed'; ELSE final_status:='queued';delay:=least(3600,15*(2^least(item.attempts-1,8)))::integer; END IF;
 ELSE
  INSERT INTO public.template_source_scan_attestations(agency_id,asset_id,source_version,content_sha256,byte_size,renderer_profile,outcome,attempt,scanner_login)
  VALUES(p_agency,p_asset,item.source_version,item.content_sha256,item.byte_size,item.renderer_profile,p_outcome,item.attempts,session_user);
 END IF;
 UPDATE public.template_source_scan_jobs j SET status=final_status,lease_token=NULL,lease_until=NULL,retry_after=CASE WHEN delay IS NOT NULL THEN clock_timestamp()+make_interval(secs=>delay) END
 WHERE j.agency_id=p_agency AND j.asset_id=p_asset;
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
 VALUES(gen_random_uuid(),p_agency,'00000000-0000-4000-8000-000000000018','agency.document_template_source.scan_'||CASE WHEN final_status='queued' THEN 'unavailable' ELSE final_status END,'document_template_source_asset',p_asset,CASE WHEN final_status IN ('clean','rejected') THEN 'success' ELSE 'failure' END,'{}',gen_random_uuid()::text);
 RETURN QUERY SELECT CASE WHEN final_status='queued' THEN 'unavailable' ELSE final_status END,delay;
END $$;
ALTER FUNCTION public.app_finish_template_source_scan(uuid,uuid,uuid,integer,text,text) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.app_finish_template_source_scan(uuid,uuid,uuid,integer,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_finish_template_source_scan(uuid,uuid,uuid,integer,text,text) TO ocs_scanner;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_template_source_scan;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type=ANY(ARRAY['agency.document_template_source.scan_clean','agency.document_template_source.scan_rejected','agency.document_template_source.scan_unavailable','agency.document_template_source.scan_failed']) OR public.ocs_audit_type_before_template_source_scan(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_template_source_scan;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type=ANY(ARRAY['agency.document_template_source.scan_clean','agency.document_template_source.scan_rejected','agency.document_template_source.scan_unavailable','agency.document_template_source.scan_failed']) THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_template_source_scan(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_template_source_scan;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type=ANY(ARRAY['agency.document_template_source.scan_clean','agency.document_template_source.scan_rejected','agency.document_template_source.scan_unavailable','agency.document_template_source.scan_failed']) THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_template_source_scan(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_template_source_scan(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_template_source_scan(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_template_source_scan(text,jsonb) FROM PUBLIC;
COMMIT;
