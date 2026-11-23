BEGIN;
-- Logo identity, nonce, quarantine state and bytes remain append-only.
-- Scan evidence is private and never authorizes publication by itself.
CREATE TABLE agency_logo_scan_jobs (
 agency_id uuid NOT NULL,
 asset_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','clean','rejected','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 lease_token uuid,
 lease_until timestamptz,
 retry_after timestamptz,
 PRIMARY KEY(agency_id,asset_id),
 FOREIGN KEY(agency_id,asset_id) REFERENCES agency_logo_assets(agency_id,id),
 CHECK((status='leased')=(lease_token IS NOT NULL AND lease_until IS NOT NULL)),
 CHECK(status='leased' OR (lease_token IS NULL AND lease_until IS NULL))
);
CREATE TABLE agency_logo_scan_attestations (
 agency_id uuid NOT NULL,
 asset_id uuid NOT NULL,
 asset_version integer NOT NULL CHECK(asset_version>0),
 content_sha256 char(64) NOT NULL CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 1 AND 262144),
 width integer NOT NULL CHECK(width BETWEEN 1 AND 1024),
 height integer NOT NULL CHECK(height BETWEEN 1 AND 1024),
 image_profile text NOT NULL CHECK(image_profile='ocs-agency-logo-static-png-v1'),
 outcome text NOT NULL CHECK(outcome IN ('clean','rejected')),
 attempt integer NOT NULL CHECK(attempt BETWEEN 1 AND 5),
 scanner_login name NOT NULL,
 attested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,asset_id),
 FOREIGN KEY(agency_id,asset_id) REFERENCES agency_logo_assets(agency_id,id)
);
ALTER TABLE agency_logo_scan_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_logo_scan_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY logo_scan_jobs_tenant ON agency_logo_scan_jobs USING(agency_id=app_current_agency());
ALTER TABLE agency_logo_scan_attestations ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_logo_scan_attestations FORCE ROW LEVEL SECURITY;
CREATE POLICY logo_scan_attestations_tenant ON agency_logo_scan_attestations USING(agency_id=app_current_agency());
REVOKE ALL ON agency_logo_scan_jobs,agency_logo_scan_attestations FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT(agency_id,id,asset_version,content_sha256,byte_size,image_profile,width,height,storage_key) ON agency_logo_assets TO ocs_scanner_transition;
GRANT SELECT,INSERT,UPDATE ON agency_logo_scan_jobs TO ocs_scanner_transition;
GRANT INSERT ON agency_logo_scan_attestations TO ocs_scanner_transition;

CREATE FUNCTION public.enqueue_agency_logo_scan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 INSERT INTO public.agency_logo_scan_jobs(agency_id,asset_id) VALUES(NEW.agency_id,NEW.id);
 RETURN NEW;
END $$;
ALTER FUNCTION public.enqueue_agency_logo_scan() OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.enqueue_agency_logo_scan() FROM PUBLIC;
CREATE TRIGGER agency_logo_scan_enqueue AFTER INSERT ON agency_logo_assets
 FOR EACH ROW EXECUTE FUNCTION public.enqueue_agency_logo_scan();
-- Existing immutable logo assets enter exactly the same pending queue.
INSERT INTO agency_logo_scan_jobs(agency_id,asset_id) SELECT agency_id,id FROM agency_logo_assets;

CREATE TRIGGER agency_logo_scan_attestation_immutable BEFORE UPDATE OR DELETE ON agency_logo_scan_attestations FOR EACH ROW EXECUTE FUNCTION public.guard_agency_logo_immutable();

CREATE FUNCTION public.app_lease_agency_logo_scan(p_agency uuid,p_asset uuid,p_seconds integer)
RETURNS TABLE(asset_id uuid,asset_version integer,content_sha256 text,byte_size integer,image_profile text,width integer,height integer,storage_key text,lease_token uuid,attempt integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; exhausted record;
BEGIN
 PERFORM public.app_lock_template_source_scanner(p_agency);
 IF p_seconds IS NULL OR p_seconds<30 OR p_seconds>900 THEN RAISE EXCEPTION 'logo scan lease invalid' USING ERRCODE='22023'; END IF;
 FOR exhausted IN UPDATE public.agency_logo_scan_jobs j SET status='failed',lease_token=NULL,lease_until=NULL,retry_after=NULL
 WHERE j.agency_id=p_agency AND (p_asset IS NULL OR j.asset_id=p_asset) AND j.status='leased' AND j.attempts=5 AND j.lease_until<=clock_timestamp()
 RETURNING j.asset_id LOOP
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),p_agency,'00000000-0000-4000-8000-000000000018','agency.logo.scan_failed','agency_logo_asset',exhausted.asset_id,'failure','{}',gen_random_uuid()::text);
 END LOOP;
 SELECT j.asset_id INTO item FROM public.agency_logo_scan_jobs j
 WHERE j.agency_id=p_agency AND (p_asset IS NULL OR j.asset_id=p_asset) AND j.attempts<5
 AND ((j.status='queued' AND (j.retry_after IS NULL OR j.retry_after<=clock_timestamp())) OR (j.status='leased' AND j.lease_until<=clock_timestamp()))
 ORDER BY j.asset_id FOR UPDATE OF j SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE public.agency_logo_scan_jobs j SET status='leased',attempts=j.attempts+1,lease_token=gen_random_uuid(),lease_until=clock_timestamp()+make_interval(secs=>p_seconds),retry_after=NULL
 WHERE j.agency_id=p_agency AND j.asset_id=item.asset_id;
 RETURN QUERY SELECT s.id,s.asset_version,s.content_sha256::text,s.byte_size,s.image_profile,s.width,s.height,s.storage_key,j.lease_token,j.attempts
 FROM public.agency_logo_assets s JOIN public.agency_logo_scan_jobs j ON j.agency_id=s.agency_id AND j.asset_id=s.id
 WHERE s.agency_id=p_agency AND s.id=item.asset_id;
END $$;
ALTER FUNCTION public.app_lease_agency_logo_scan(uuid,uuid,integer) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.app_lease_agency_logo_scan(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lease_agency_logo_scan(uuid,uuid,integer) TO ocs_scanner;

CREATE FUNCTION public.app_finish_agency_logo_scan(p_agency uuid,p_asset uuid,p_token uuid,p_version integer,p_sha text,p_bytes integer,p_profile text,p_width integer,p_height integer,p_outcome text)
RETURNS TABLE(status text,retry_after_seconds integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; delay integer; final_status text;
BEGIN
 PERFORM public.app_lock_template_source_scanner(p_agency);
 IF p_asset IS NULL OR p_token IS NULL OR p_version IS NULL OR p_version<1 OR p_sha IS NULL OR p_sha!~'^[a-f0-9]{64}$'
 OR p_bytes IS NULL OR p_bytes<1 OR p_bytes>262144 OR p_profile IS DISTINCT FROM 'ocs-agency-logo-static-png-v1' OR p_width IS NULL OR p_width<1 OR p_width>1024 OR p_height IS NULL OR p_height<1 OR p_height>1024
 OR p_outcome IS NULL OR p_outcome NOT IN ('clean','rejected','unavailable') THEN RAISE EXCEPTION 'logo scan outcome invalid' USING ERRCODE='22023'; END IF;
 SELECT j.*,s.asset_version,s.content_sha256,s.byte_size,s.image_profile,s.width,s.height INTO item
 FROM public.agency_logo_scan_jobs j JOIN public.agency_logo_assets s ON s.agency_id=j.agency_id AND s.id=j.asset_id
 WHERE j.agency_id=p_agency AND j.asset_id=p_asset FOR UPDATE OF j;
 IF NOT FOUND OR item.status<>'leased' OR item.lease_token IS DISTINCT FROM p_token OR item.lease_until<=clock_timestamp()
 OR item.asset_version<>p_version OR item.content_sha256<>p_sha OR item.byte_size<>p_bytes OR item.image_profile<>p_profile OR item.width<>p_width OR item.height<>p_height THEN
  RETURN QUERY SELECT 'lease_lost'::text,NULL::integer; RETURN;
 END IF;
 final_status:=p_outcome;
 IF p_outcome='unavailable' THEN
  IF item.attempts>=5 THEN final_status:='failed'; ELSE final_status:='queued';delay:=least(3600,15*(2^least(item.attempts-1,8)))::integer; END IF;
 ELSE
  INSERT INTO public.agency_logo_scan_attestations(agency_id,asset_id,asset_version,content_sha256,byte_size,image_profile,width,height,outcome,attempt,scanner_login)
  VALUES(p_agency,p_asset,item.asset_version,item.content_sha256,item.byte_size,item.image_profile,item.width,item.height,p_outcome,item.attempts,session_user);
 END IF;
 UPDATE public.agency_logo_scan_jobs j SET status=final_status,lease_token=NULL,lease_until=NULL,retry_after=CASE WHEN delay IS NOT NULL THEN clock_timestamp()+make_interval(secs=>delay) END
 WHERE j.agency_id=p_agency AND j.asset_id=p_asset;
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
 VALUES(gen_random_uuid(),p_agency,'00000000-0000-4000-8000-000000000018','agency.logo.scan_'||CASE WHEN final_status='queued' THEN 'unavailable' ELSE final_status END,'agency_logo_asset',p_asset,CASE WHEN final_status IN ('clean','rejected') THEN 'success' ELSE 'failure' END,'{}',gen_random_uuid()::text);
 RETURN QUERY SELECT CASE WHEN final_status='queued' THEN 'unavailable' ELSE final_status END,delay;
END $$;
ALTER FUNCTION public.app_finish_agency_logo_scan(uuid,uuid,uuid,integer,text,integer,text,integer,integer,text) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION public.app_finish_agency_logo_scan(uuid,uuid,uuid,integer,text,integer,text,integer,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_finish_agency_logo_scan(uuid,uuid,uuid,integer,text,integer,text,integer,integer,text) TO ocs_scanner;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_agency_logo_scan;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type=ANY(ARRAY['agency.logo.scan_clean','agency.logo.scan_rejected','agency.logo.scan_unavailable','agency.logo.scan_failed']) OR public.ocs_audit_type_before_agency_logo_scan(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_agency_logo_scan;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type=ANY(ARRAY['agency.logo.scan_clean','agency.logo.scan_rejected','agency.logo.scan_unavailable','agency.logo.scan_failed']) THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_agency_logo_scan(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_agency_logo_scan;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type=ANY(ARRAY['agency.logo.scan_clean','agency.logo.scan_rejected','agency.logo.scan_unavailable','agency.logo.scan_failed']) THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_agency_logo_scan(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_agency_logo_scan(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_agency_logo_scan(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_agency_logo_scan(text,jsonb) FROM PUBLIC;
GRANT SELECT(agency_id,id,asset_version,content_sha256,byte_size,image_profile,width,height) ON agency_logo_assets TO ocs_agency_logo_intent_transition;
GRANT SELECT(agency_id,asset_id,status,attempts,retry_after,lease_until) ON agency_logo_scan_jobs TO ocs_agency_logo_intent_transition;
GRANT SELECT(agency_id,asset_id,asset_version,content_sha256,byte_size,image_profile,width,height,outcome) ON agency_logo_scan_attestations TO ocs_agency_logo_intent_transition;
CREATE FUNCTION public.app_read_agency_logo_scan_lifecycle(p_member uuid,p_role text,p_asset uuid,p_version integer,p_sha text)
RETURNS TABLE(state text,scan_state text,attempts integer,retry_after_seconds integer,lease_expired boolean,review_eligible boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record;coherent boolean;
BEGIN
 IF NOT public.app_lock_agency_logo_admin(p_member,p_role) THEN RETURN QUERY SELECT 'denied'::text,NULL::text,NULL::integer,NULL::integer,NULL::boolean,false;RETURN;END IF;
 IF p_asset IS NULL OR p_version IS NULL OR p_version<1 OR p_sha IS NULL OR p_sha!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'logo lifecycle reference invalid' USING ERRCODE='22023';END IF;
 SELECT a.asset_version,a.content_sha256,a.byte_size,a.image_profile,a.width,a.height,j.status,j.attempts,j.retry_after,j.lease_until,t.asset_version AS attested_version,t.content_sha256 AS attested_sha,t.byte_size AS attested_size,t.image_profile AS attested_profile,t.width AS attested_width,t.height AS attested_height,t.outcome INTO item
 FROM public.agency_logo_assets a JOIN public.agency_logo_scan_jobs j ON j.agency_id=a.agency_id AND j.asset_id=a.id LEFT JOIN public.agency_logo_scan_attestations t ON t.agency_id=a.agency_id AND t.asset_id=a.id
 WHERE a.agency_id=public.app_current_agency() AND a.id=p_asset;
 IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::text,NULL::integer,NULL::integer,NULL::boolean,false;RETURN;END IF;
 IF item.asset_version<>p_version OR item.content_sha256<>p_sha THEN RETURN QUERY SELECT 'stale'::text,NULL::text,NULL::integer,NULL::integer,NULL::boolean,false;RETURN;END IF;
 coherent:=COALESCE(item.attested_version=item.asset_version AND item.attested_sha=item.content_sha256 AND item.attested_size=item.byte_size AND item.attested_profile=item.image_profile AND item.attested_width=item.width AND item.attested_height=item.height AND item.outcome=item.status,false);
 RETURN QUERY SELECT 'current'::text,CASE WHEN item.status IN ('clean','rejected') AND NOT coherent THEN 'inconsistent' ELSE item.status END,item.attempts,CASE WHEN item.status='queued' AND item.retry_after IS NOT NULL THEN greatest(0,ceil(extract(epoch FROM item.retry_after-clock_timestamp())))::integer ELSE NULL::integer END,COALESCE(item.status='leased' AND item.lease_until<=clock_timestamp(),false),item.status='clean' AND coherent;
END $$;
ALTER FUNCTION public.app_read_agency_logo_scan_lifecycle(uuid,text,uuid,integer,text) OWNER TO ocs_agency_logo_intent_transition;
REVOKE ALL ON FUNCTION public.app_read_agency_logo_scan_lifecycle(uuid,text,uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_read_agency_logo_scan_lifecycle(uuid,text,uuid,integer,text) TO ocs_app;
COMMENT ON TABLE agency_logo_scan_attestations IS 'Immutable private exact-byte scanner evidence; no publication pointer, public URL or approved purge lifecycle.';
COMMIT;
