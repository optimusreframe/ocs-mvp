BEGIN;

CREATE FUNCTION public.app_lock_template_source_asset_authority(p_member uuid,p_role text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE caps text[];
BEGIN
 PERFORM m.id FROM public.memberships m
 JOIN public.agencies a ON a.id=m.agency_id AND a.status='active'
 JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active'
 WHERE m.agency_id=public.app_current_agency() AND m.id=p_member
 AND m.user_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
 AND m.role=p_role AND m.status='active'
 AND p_role IN ('agency_admin','adjuster','assistant','accounting')
 FOR SHARE OF m,a,p;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_role='agency_admin' THEN RETURN true; END IF;
 SELECT capabilities INTO caps FROM public.agency_role_capabilities
 WHERE agency_id=public.app_current_agency() AND role=p_role FOR SHARE;
 RETURN COALESCE(caps @> ARRAY['documents.read','documents.write','documents.templates.manage']::text[],false);
END $$;
REVOKE ALL ON FUNCTION public.app_lock_template_source_asset_authority(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lock_template_source_asset_authority(uuid,text) TO ocs_app;

CREATE TABLE document_template_source_assets (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 id uuid NOT NULL,
 template_draft_id uuid NOT NULL,
 template_version integer NOT NULL CHECK(template_version>0),
 source_version integer NOT NULL CHECK(source_version>0),
 content_sha256 char(64) NOT NULL CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 8 AND 2097152),
 media_type text NOT NULL DEFAULT 'application/pdf' CHECK(media_type='application/pdf'),
 renderer_profile text NOT NULL CHECK(renderer_profile='acroform-text-v1'),
 storage_key text NOT NULL CHECK(storage_key=agency_id::text||'/template-sources/'||id::text||'/'||content_sha256||'.quarantine'),
 status text NOT NULL DEFAULT 'quarantined' CHECK(status='quarantined'),
 scan_status text NOT NULL DEFAULT 'pending' CHECK(scan_status='pending'),
 created_by uuid NOT NULL,
 created_by_membership uuid NOT NULL,
 created_by_role text NOT NULL CHECK(created_by_role IN ('agency_admin','adjuster','assistant','accounting')),
 creation_key_hash char(64) NOT NULL CHECK(creation_key_hash ~ '^[a-f0-9]{64}$'),
 creation_request_hash char(64) NOT NULL CHECK(creation_request_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),
 UNIQUE(agency_id,template_draft_id,source_version),
 UNIQUE(agency_id,created_by,creation_key_hash),
 FOREIGN KEY(agency_id,template_draft_id) REFERENCES agency_document_template_drafts(agency_id,id)
);
ALTER TABLE document_template_source_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_template_source_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY template_source_tenant ON document_template_source_assets
 USING(agency_id=app_current_agency())
 WITH CHECK(agency_id=app_current_agency() AND created_by=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON document_template_source_assets TO ocs_app;
REVOKE UPDATE,DELETE,TRUNCATE ON document_template_source_assets FROM PUBLIC,ocs_app,ocs_scanner;

CREATE FUNCTION public.guard_template_source_asset_intake() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE parent_version integer; parent_status text; next_version integer;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'template source asset identity and nonce are immutable' USING ERRCODE='23514'; END IF;
 IF NEW.agency_id IS DISTINCT FROM public.app_current_agency()
 OR NEW.created_by IS DISTINCT FROM nullif(current_setting('ocs.actor_id',true),'')::uuid
 OR NOT public.app_lock_template_source_asset_authority(NEW.created_by_membership,NEW.created_by_role)
 THEN RAISE EXCEPTION 'template source intake authority unavailable' USING ERRCODE='42501'; END IF;
 SELECT version,status INTO parent_version,parent_status FROM public.agency_document_template_drafts
 WHERE agency_id=NEW.agency_id AND id=NEW.template_draft_id FOR UPDATE;
 IF parent_version IS NULL OR parent_status<>'draft' OR parent_version<>NEW.template_version
 THEN RAISE EXCEPTION 'template source parent version changed' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(max(source_version),0)+1 INTO next_version FROM public.document_template_source_assets
 WHERE agency_id=NEW.agency_id AND template_draft_id=NEW.template_draft_id;
 IF NEW.source_version<>next_version THEN RAISE EXCEPTION 'template source version changed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER template_source_asset_intake BEFORE INSERT OR UPDATE OR DELETE ON document_template_source_assets
 FOR EACH ROW EXECUTE FUNCTION public.guard_template_source_asset_intake();
COMMENT ON TABLE document_template_source_assets IS 'Immutable private source PDF intake and spent creation nonce. Always quarantined/pending until a separately reviewed scanner lifecycle exists. No approved purge, no public URL, no implicit Claim or policy_source.';

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_template_source_asset;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='agency.document_template_source.quarantined' OR public.ocs_audit_type_before_template_source_asset(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_template_source_asset;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='agency.document_template_source.quarantined' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_template_source_asset(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_template_source_asset;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='agency.document_template_source.quarantined' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_template_source_asset(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_template_source_asset(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_template_source_asset(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_template_source_asset(text,jsonb) FROM PUBLIC;
CREATE FUNCTION public.audit_template_source_asset_intake() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
 VALUES(gen_random_uuid(),NEW.agency_id,NEW.created_by,'agency.document_template_source.quarantined','document_template_source_asset',NEW.id,'success','{}'::jsonb,'template-source:'||NEW.id::text);
 RETURN NEW;
END $$;
CREATE TRIGGER template_source_asset_audit AFTER INSERT ON document_template_source_assets
 FOR EACH ROW EXECUTE FUNCTION public.audit_template_source_asset_intake();
REVOKE ALL ON FUNCTION public.guard_template_source_asset_intake(),public.audit_template_source_asset_intake() FROM PUBLIC;
COMMIT;
