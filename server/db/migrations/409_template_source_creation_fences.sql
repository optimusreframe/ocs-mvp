BEGIN;
CREATE ROLE ocs_template_source_intent_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_template_source_intent_transition;
GRANT EXECUTE ON FUNCTION public.app_current_agency(),public.app_lock_template_source_asset_authority(uuid,text) TO ocs_template_source_intent_transition;
GRANT SELECT(agency_id,created_by,creation_key_hash,template_draft_id,template_version,content_sha256,byte_size) ON document_template_source_assets TO ocs_template_source_intent_transition;
CREATE TABLE template_source_creation_fences (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 draft_id uuid NOT NULL,
 template_version integer NOT NULL CHECK(template_version>0),
 source_sha256 char(64) NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 8 AND 2097152),
 created_by_membership uuid NOT NULL,
 created_by_role text NOT NULL CHECK(created_by_role IN ('agency_admin','adjuster','assistant','accounting')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash)
);
ALTER TABLE template_source_creation_fences ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_source_creation_fences FORCE ROW LEVEL SECURITY;
CREATE POLICY template_source_creation_fence_tenant ON template_source_creation_fences USING(agency_id=app_current_agency());
REVOKE ALL ON template_source_creation_fences FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT,INSERT ON template_source_creation_fences TO ocs_template_source_intent_transition;
GRANT INSERT(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) ON audit_events TO ocs_template_source_intent_transition;
CREATE FUNCTION public.template_source_fence_budget() RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE n bigint; own bigint;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN 'isolation';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('template-source-fence-budget:'||public.app_current_agency()::text,0));
 SELECT count(*),count(*) FILTER(WHERE actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid) INTO n,own FROM public.template_source_creation_fences WHERE agency_id=public.app_current_agency();
 IF own>=128 THEN RETURN 'quota_actor';END IF;
 IF n>=512 THEN RETURN 'quota_agency';END IF;
 RETURN 'eligible';
END $$;
ALTER FUNCTION public.template_source_fence_budget() OWNER TO ocs_template_source_intent_transition;
REVOKE ALL ON FUNCTION public.template_source_fence_budget() FROM PUBLIC,ocs_app,ocs_scanner;
CREATE FUNCTION public.guard_template_source_creation_fence_insert() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF current_user<>'ocs_template_source_intent_transition' OR NEW.agency_id IS DISTINCT FROM public.app_current_agency() OR NEW.actor_id IS DISTINCT FROM nullif(current_setting('ocs.actor_id',true),'')::uuid OR NOT public.app_lock_template_source_asset_authority(NEW.created_by_membership,NEW.created_by_role) OR public.template_source_fence_budget()<>'eligible' THEN RAISE EXCEPTION 'source creation fence authority or budget unavailable' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_template_source_creation_fence_insert() FROM PUBLIC;
CREATE TRIGGER template_source_creation_fence_insert BEFORE INSERT ON template_source_creation_fences FOR EACH ROW EXECUTE FUNCTION public.guard_template_source_creation_fence_insert();
CREATE TRIGGER template_source_creation_fence_immutable BEFORE UPDATE OR DELETE ON template_source_creation_fences FOR EACH ROW EXECUTE FUNCTION public.guard_template_source_scan_attestation();
CREATE FUNCTION public.app_template_source_creation_outcome(p_member uuid,p_role text,p_key text,p_draft uuid,p_version integer,p_sha text,p_bytes integer,p_cancel boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; budget text; actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
BEGIN
 IF NOT public.app_lock_template_source_asset_authority(p_member,p_role) THEN RETURN 'denied';END IF;
 IF p_key IS NULL OR p_key!~'^[a-f0-9]{64}$' OR p_draft IS NULL OR p_version IS NULL OR p_version<1 OR p_sha IS NULL OR p_sha!~'^[a-f0-9]{64}$' OR p_bytes IS NULL OR p_bytes<8 OR p_bytes>2097152 OR p_cancel IS NULL THEN RAISE EXCEPTION 'source creation reference invalid' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(public.app_current_agency()::text||':'||actor::text||':template-source:'||p_key,0));
 SELECT a.template_draft_id AS draft_id,a.template_version,a.content_sha256 AS source_sha256,a.byte_size INTO item FROM public.document_template_source_assets a WHERE a.agency_id=public.app_current_agency() AND a.created_by=actor AND a.creation_key_hash=p_key;
 IF FOUND THEN
  IF item.draft_id<>p_draft OR item.template_version<>p_version OR item.source_sha256<>p_sha OR item.byte_size<>p_bytes THEN RETURN 'conflict';END IF;
  RETURN 'committed';
 END IF;
 SELECT * INTO item FROM public.template_source_creation_fences f WHERE f.agency_id=public.app_current_agency() AND f.actor_id=actor AND f.key_hash=p_key;
 IF FOUND THEN
  IF item.draft_id<>p_draft OR item.template_version<>p_version OR item.source_sha256<>p_sha OR item.byte_size<>p_bytes THEN RETURN 'conflict';END IF;
  RETURN 'cancelled';
 END IF;
 IF NOT p_cancel THEN RETURN 'unknown';END IF;
 budget:=public.template_source_fence_budget();IF budget<>'eligible' THEN RETURN budget;END IF;
 INSERT INTO public.template_source_creation_fences(agency_id,actor_id,key_hash,draft_id,template_version,source_sha256,byte_size,created_by_membership,created_by_role) VALUES(public.app_current_agency(),actor,p_key,p_draft,p_version,p_sha,p_bytes,p_member,p_role);
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES(gen_random_uuid(),public.app_current_agency(),actor,'agency.document_template_source.creation_cancelled','agency_document_template_draft',p_draft,'success','{}'::jsonb,gen_random_uuid()::text);
 RETURN 'cancelled';
END $$;
ALTER FUNCTION public.app_template_source_creation_outcome(uuid,text,text,uuid,integer,text,integer,boolean) OWNER TO ocs_template_source_intent_transition;
REVOKE ALL ON FUNCTION public.app_template_source_creation_outcome(uuid,text,text,uuid,integer,text,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_template_source_creation_outcome(uuid,text,text,uuid,integer,text,integer,boolean) TO ocs_app;
-- Direct INSERT shares exactly the same nonce fence as the repository, before quota and parent locks.
CREATE OR REPLACE FUNCTION public.guard_template_source_asset_budget() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE outcome text;
BEGIN
 outcome:=public.app_template_source_creation_outcome(NEW.created_by_membership,NEW.created_by_role,NEW.creation_key_hash,NEW.template_draft_id,NEW.template_version,NEW.content_sha256,NEW.byte_size,false);
 IF outcome NOT IN ('unknown','committed') THEN RAISE EXCEPTION 'source creation intent unavailable' USING ERRCODE='23514',DETAIL=outcome;END IF;
 outcome:=public.app_check_template_source_budget(NEW.created_by_membership,NEW.created_by_role,NEW.template_draft_id,NEW.template_version,NEW.byte_size);
 IF NEW.agency_id IS DISTINCT FROM public.app_current_agency() OR outcome<>'eligible' THEN RAISE EXCEPTION 'template source admission budget unavailable' USING ERRCODE='23514',DETAIL=outcome;END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_source_creation_fence;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT p_event_type='agency.document_template_source.creation_cancelled' OR public.ocs_audit_type_before_source_creation_fence(p_event_type) $$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_source_creation_fence;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type='agency.document_template_source.creation_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_source_creation_fence(p_event_type,p_changes) END $$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_source_creation_fence;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type='agency.document_template_source.creation_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_source_creation_fence(p_event_type,p_changes) END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_source_creation_fence(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_source_creation_fence(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_source_creation_fence(text,jsonb) FROM PUBLIC;
COMMIT;
