BEGIN;
CREATE FUNCTION public.app_lock_agency_logo_admin(p_member uuid,p_role text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_role IS DISTINCT FROM 'agency_admin' OR current_setting('transaction_isolation')<>'read committed' THEN RETURN false;END IF;
 PERFORM m.id FROM public.memberships m JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active'
 WHERE m.agency_id=public.app_current_agency() AND m.id=p_member AND m.user_id=nullif(current_setting('ocs.actor_id',true),'')::uuid AND m.role=p_role AND m.status='active' FOR SHARE OF m,p;
 IF NOT FOUND THEN RETURN false;END IF;
 PERFORM id FROM public.agencies WHERE id=public.app_current_agency() AND status='active' FOR UPDATE;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.app_lock_agency_logo_admin(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lock_agency_logo_admin(uuid,text) TO ocs_app;
CREATE ROLE ocs_agency_logo_intent_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_agency_logo_intent_transition;
GRANT EXECUTE ON FUNCTION public.app_current_agency(),public.app_lock_agency_logo_admin(uuid,text) TO ocs_agency_logo_intent_transition;
CREATE FUNCTION public.app_is_agency_logo_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.memberships m JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active' JOIN public.agencies a ON a.id=m.agency_id AND a.status='active' WHERE m.agency_id=public.app_current_agency() AND m.user_id=nullif(current_setting('ocs.actor_id',true),'')::uuid AND m.role='agency_admin' AND m.status='active')
$$;
REVOKE ALL ON FUNCTION public.app_is_agency_logo_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_is_agency_logo_admin() TO ocs_app,ocs_agency_logo_intent_transition;
CREATE TABLE agency_logo_assets (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 id uuid NOT NULL,
 asset_version integer NOT NULL CHECK(asset_version>0),
 expected_settings_version integer NOT NULL CHECK(expected_settings_version>0),
 content_sha256 char(64) NOT NULL CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 1 AND 262144),
 width integer NOT NULL CHECK(width BETWEEN 1 AND 1024),
 height integer NOT NULL CHECK(height BETWEEN 1 AND 1024),
 media_type text NOT NULL CHECK(media_type='image/png'),
 image_profile text NOT NULL CHECK(image_profile='ocs-agency-logo-static-png-v1'),
 storage_key text NOT NULL CHECK(storage_key=agency_id::text||'/branding/logos/'||id::text||'/'||content_sha256||'.quarantine'),
 status text NOT NULL DEFAULT 'quarantined' CHECK(status='quarantined'),
 scan_status text NOT NULL DEFAULT 'pending' CHECK(scan_status='pending'),
 created_by uuid NOT NULL,
 created_by_membership uuid NOT NULL,
 created_by_role text NOT NULL CHECK(created_by_role='agency_admin'),
 creation_key_hash char(64) NOT NULL CHECK(creation_key_hash ~ '^[a-f0-9]{64}$'),
 creation_request_hash char(64) NOT NULL CHECK(creation_request_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),
 UNIQUE(agency_id,asset_version),
 UNIQUE(agency_id,created_by,creation_key_hash)
);
CREATE TABLE agency_logo_creation_fences (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 request_hash char(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 expected_settings_version integer NOT NULL CHECK(expected_settings_version>0),
 created_by_membership uuid NOT NULL,
 created_by_role text NOT NULL CHECK(created_by_role='agency_admin'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash)
);
ALTER TABLE agency_logo_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_logo_assets FORCE ROW LEVEL SECURITY;
ALTER TABLE agency_logo_creation_fences ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_logo_creation_fences FORCE ROW LEVEL SECURITY;
CREATE POLICY agency_logo_asset_tenant ON agency_logo_assets USING(agency_id=app_current_agency() AND app_is_agency_logo_admin()) WITH CHECK(agency_id=app_current_agency() AND created_by=nullif(current_setting('ocs.actor_id',true),'')::uuid);
CREATE POLICY agency_logo_fence_tenant ON agency_logo_creation_fences USING(agency_id=app_current_agency() AND app_is_agency_logo_admin()) WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
REVOKE ALL ON agency_logo_assets,agency_logo_creation_fences FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT,INSERT ON agency_logo_assets TO ocs_app;
GRANT SELECT(agency_id,created_by,creation_key_hash,creation_request_hash,expected_settings_version) ON agency_logo_assets TO ocs_agency_logo_intent_transition;
GRANT SELECT,INSERT ON agency_logo_creation_fences TO ocs_agency_logo_intent_transition;
GRANT INSERT(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) ON audit_events TO ocs_agency_logo_intent_transition;
CREATE FUNCTION public.guard_agency_logo_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'agency logo identity and spent nonce are immutable' USING ERRCODE='23514';END $$;
REVOKE ALL ON FUNCTION public.guard_agency_logo_immutable() FROM PUBLIC;
CREATE TRIGGER agency_logo_asset_immutable BEFORE UPDATE OR DELETE ON agency_logo_assets FOR EACH ROW EXECUTE FUNCTION public.guard_agency_logo_immutable();
CREATE TRIGGER agency_logo_fence_immutable BEFORE UPDATE OR DELETE ON agency_logo_creation_fences FOR EACH ROW EXECUTE FUNCTION public.guard_agency_logo_immutable();
CREATE FUNCTION public.app_agency_logo_creation_outcome(p_member uuid,p_role text,p_key text,p_hash text,p_version integer,p_cancel boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; n bigint;own bigint;actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
BEGIN
 IF NOT public.app_lock_agency_logo_admin(p_member,p_role) THEN RETURN 'denied';END IF;
 IF p_key IS NULL OR p_key!~'^[a-f0-9]{64}$' OR p_hash IS NULL OR p_hash!~'^[a-f0-9]{64}$' OR p_version IS NULL OR p_version<1 OR p_cancel IS NULL THEN RAISE EXCEPTION 'agency logo creation reference invalid' USING ERRCODE='22023';END IF;
 SELECT creation_request_hash AS request_hash,expected_settings_version INTO item FROM public.agency_logo_assets WHERE agency_id=public.app_current_agency() AND created_by=actor AND creation_key_hash=p_key;
 IF FOUND THEN IF item.request_hash<>p_hash OR item.expected_settings_version<>p_version THEN RETURN 'conflict';END IF;RETURN 'committed';END IF;
 SELECT request_hash,expected_settings_version INTO item FROM public.agency_logo_creation_fences WHERE agency_id=public.app_current_agency() AND actor_id=actor AND key_hash=p_key;
 IF FOUND THEN IF item.request_hash<>p_hash OR item.expected_settings_version<>p_version THEN RETURN 'conflict';END IF;RETURN 'cancelled';END IF;
 IF NOT p_cancel THEN RETURN 'unknown';END IF;
 SELECT count(*),count(*) FILTER(WHERE actor_id=actor) INTO n,own FROM public.agency_logo_creation_fences WHERE agency_id=public.app_current_agency();
 IF own>=128 THEN RETURN 'quota_actor';END IF;IF n>=512 THEN RETURN 'quota_agency';END IF;
 INSERT INTO public.agency_logo_creation_fences(agency_id,actor_id,key_hash,request_hash,expected_settings_version,created_by_membership,created_by_role) VALUES(public.app_current_agency(),actor,p_key,p_hash,p_version,p_member,p_role);
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES(gen_random_uuid(),public.app_current_agency(),actor,'agency.logo.creation_cancelled','agency',public.app_current_agency(),'success','{}'::jsonb,gen_random_uuid()::text);
 RETURN 'cancelled';
END $$;
ALTER FUNCTION public.app_agency_logo_creation_outcome(uuid,text,text,text,integer,boolean) OWNER TO ocs_agency_logo_intent_transition;
REVOKE ALL ON FUNCTION public.app_agency_logo_creation_outcome(uuid,text,text,text,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_agency_logo_creation_outcome(uuid,text,text,text,integer,boolean) TO ocs_app;
CREATE FUNCTION public.guard_agency_logo_fence_insert() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF current_user<>'ocs_agency_logo_intent_transition' OR NEW.agency_id IS DISTINCT FROM public.app_current_agency() OR NEW.actor_id IS DISTINCT FROM nullif(current_setting('ocs.actor_id',true),'')::uuid OR NOT public.app_lock_agency_logo_admin(NEW.created_by_membership,NEW.created_by_role) THEN RAISE EXCEPTION 'agency logo fence authority unavailable' USING ERRCODE='42501';END IF;RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_agency_logo_fence_insert() FROM PUBLIC;
CREATE TRIGGER agency_logo_fence_insert BEFORE INSERT ON agency_logo_creation_fences FOR EACH ROW EXECUTE FUNCTION public.guard_agency_logo_fence_insert();
CREATE FUNCTION public.guard_agency_logo_asset_intake() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE current_version integer;next_version integer;n bigint;outcome text;
BEGIN
 IF NEW.agency_id IS DISTINCT FROM public.app_current_agency() OR NEW.created_by IS DISTINCT FROM nullif(current_setting('ocs.actor_id',true),'')::uuid OR NOT public.app_lock_agency_logo_admin(NEW.created_by_membership,NEW.created_by_role) THEN RAISE EXCEPTION 'agency logo intake authority unavailable' USING ERRCODE='42501';END IF;
 outcome:=public.app_agency_logo_creation_outcome(NEW.created_by_membership,NEW.created_by_role,NEW.creation_key_hash,NEW.creation_request_hash,NEW.expected_settings_version,false);
 IF outcome<>'unknown' THEN RAISE EXCEPTION 'agency logo creation nonce unavailable' USING ERRCODE='23514';END IF;
 SELECT settings_version INTO current_version FROM public.agencies WHERE id=NEW.agency_id;
 IF current_version<>NEW.expected_settings_version THEN RAISE EXCEPTION 'agency logo settings version changed' USING ERRCODE='23514';END IF;
 SELECT COALESCE(max(asset_version),0)+1,count(*) INTO next_version,n FROM public.agency_logo_assets WHERE agency_id=NEW.agency_id;
 IF NEW.asset_version<>next_version OR n>=64 THEN RAISE EXCEPTION 'agency logo intake version or budget unavailable' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_agency_logo_asset_intake() FROM PUBLIC;
CREATE TRIGGER agency_logo_asset_intake BEFORE INSERT ON agency_logo_assets FOR EACH ROW EXECUTE FUNCTION public.guard_agency_logo_asset_intake();
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_agency_logo_intake;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT p_event_type IN ('agency.logo.quarantined','agency.logo.creation_cancelled') OR public.ocs_audit_type_before_agency_logo_intake(p_event_type)$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_agency_logo_intake;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT CASE WHEN p_event_type IN ('agency.logo.quarantined','agency.logo.creation_cancelled') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_agency_logo_intake(p_event_type,p_changes) END$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_agency_logo_intake;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT CASE WHEN p_event_type IN ('agency.logo.quarantined','agency.logo.creation_cancelled') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_agency_logo_intake(p_event_type,p_changes) END$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_agency_logo_intake(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_agency_logo_intake(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_agency_logo_intake(text,jsonb) FROM PUBLIC;
CREATE FUNCTION public.audit_agency_logo_asset_intake() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES(gen_random_uuid(),NEW.agency_id,NEW.created_by,'agency.logo.quarantined','agency_logo_asset',NEW.id,'success','{}'::jsonb,'agency-logo:'||NEW.id::text);RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.audit_agency_logo_asset_intake() FROM PUBLIC;
CREATE TRIGGER agency_logo_asset_audit AFTER INSERT ON agency_logo_assets FOR EACH ROW EXECUTE FUNCTION public.audit_agency_logo_asset_intake();
COMMENT ON TABLE agency_logo_assets IS 'Private immutable canonical PNG intake, quarantined/pending only. Not a ClaimDocument, template source, clean attestation, publication or approved purge target. No direct app update/delete or generic orphan cleanup.';
COMMENT ON TABLE agency_logo_creation_fences IS 'Actor-owned payload-free future creation fences. Spent nonce survives snapshot expiry; no independent purge/TTL approval.';
COMMIT;
