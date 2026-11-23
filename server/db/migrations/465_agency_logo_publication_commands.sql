BEGIN;
CREATE TABLE agency_logo_commands (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 id uuid NOT NULL,
 actor_id uuid NOT NULL,
 membership_id uuid NOT NULL,
 role text NOT NULL CHECK(role='agency_admin'),
 kind text NOT NULL CHECK(kind IN ('publish','retire')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 expected_settings_version integer NOT NULL CHECK(expected_settings_version>0),
 asset_id uuid NOT NULL,
 asset_version integer NOT NULL CHECK(asset_version>0),
 asset_sha256 char(64) NOT NULL CHECK(asset_sha256 ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 effect_applied boolean NOT NULL,
 result_revision integer,
 result_settings_version integer,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),
 UNIQUE(agency_id,actor_id,kind,key_hash),
 CHECK((state='committed' AND result_revision IS NOT NULL AND result_revision>=0 AND result_settings_version IS NOT NULL AND result_settings_version>0) OR(state='cancelled' AND NOT effect_applied AND result_revision IS NULL AND result_settings_version IS NULL)),
 CHECK(NOT effect_applied OR(state='committed' AND result_revision>0))
);
CREATE UNIQUE INDEX agency_logo_applied_revision ON agency_logo_commands(agency_id,result_revision) WHERE state='committed' AND effect_applied;
CREATE TABLE agency_logo_publications (
 agency_id uuid NOT NULL PRIMARY KEY REFERENCES agencies(id),
 state text NOT NULL CHECK(state IN ('published','retired')),
 revision integer NOT NULL CHECK(revision>0),
 settings_version_at_change integer NOT NULL CHECK(settings_version_at_change>0),
 asset_id uuid,
 asset_version integer,
 asset_sha256 char(64),
 last_command_id uuid NOT NULL,
 updated_by uuid NOT NULL,
 updated_by_membership uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(agency_id,asset_id) REFERENCES agency_logo_assets(agency_id,id),
 FOREIGN KEY(agency_id,last_command_id) REFERENCES agency_logo_commands(agency_id,id),
 CHECK((state='published' AND asset_id IS NOT NULL AND asset_version IS NOT NULL AND asset_version>0 AND asset_sha256 IS NOT NULL AND asset_sha256 ~ '^[a-f0-9]{64}$') OR(state='retired' AND asset_id IS NULL AND asset_version IS NULL AND asset_sha256 IS NULL))
);
ALTER TABLE agency_logo_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_logo_commands FORCE ROW LEVEL SECURITY;
ALTER TABLE agency_logo_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_logo_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY agency_logo_command_owner ON agency_logo_commands USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid AND app_is_agency_logo_admin()) WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid AND app_is_agency_logo_admin());
CREATE POLICY agency_logo_publication_tenant ON agency_logo_publications USING(agency_id=app_current_agency() AND app_is_agency_logo_admin()) WITH CHECK(agency_id=app_current_agency() AND app_is_agency_logo_admin());
REVOKE ALL ON agency_logo_commands,agency_logo_publications FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT,INSERT ON agency_logo_commands TO ocs_agency_logo_intent_transition;
GRANT SELECT,INSERT,UPDATE ON agency_logo_publications TO ocs_agency_logo_intent_transition;
GRANT SELECT(id,status,settings_version),UPDATE(settings_version) ON agencies TO ocs_agency_logo_intent_transition;
CREATE TRIGGER agency_logo_command_immutable BEFORE UPDATE OR DELETE ON agency_logo_commands FOR EACH ROW EXECUTE FUNCTION public.guard_agency_logo_immutable();
CREATE FUNCTION public.guard_agency_logo_command_insert() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF current_user<>'ocs_agency_logo_intent_transition' OR NEW.agency_id IS DISTINCT FROM public.app_current_agency() OR NEW.actor_id IS DISTINCT FROM nullif(current_setting('ocs.actor_id',true),'')::uuid OR NOT public.app_lock_agency_logo_admin(NEW.membership_id,NEW.role) THEN RAISE EXCEPTION 'logo command authority unavailable' USING ERRCODE='42501';END IF;RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_agency_logo_command_insert() FROM PUBLIC;
CREATE TRIGGER agency_logo_command_insert BEFORE INSERT ON agency_logo_commands FOR EACH ROW EXECUTE FUNCTION public.guard_agency_logo_command_insert();
CREATE FUNCTION public.guard_agency_logo_publication_write() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE receipt record;v integer;prior_revision integer;
BEGIN
 IF current_user<>'ocs_agency_logo_intent_transition' OR NEW.agency_id IS DISTINCT FROM public.app_current_agency() OR NEW.updated_by IS DISTINCT FROM nullif(current_setting('ocs.actor_id',true),'')::uuid OR NOT public.app_lock_agency_logo_admin(NEW.updated_by_membership,'agency_admin') THEN RAISE EXCEPTION 'logo publication authority unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO receipt FROM public.agency_logo_commands WHERE agency_id=NEW.agency_id AND id=NEW.last_command_id;
 SELECT settings_version INTO v FROM public.agencies WHERE id=NEW.agency_id;
 IF NOT FOUND OR receipt.state IS DISTINCT FROM 'committed' OR receipt.effect_applied IS DISTINCT FROM true OR receipt.actor_id IS DISTINCT FROM NEW.updated_by OR receipt.membership_id IS DISTINCT FROM NEW.updated_by_membership OR receipt.result_revision IS DISTINCT FROM NEW.revision OR receipt.result_settings_version IS DISTINCT FROM NEW.settings_version_at_change OR v IS DISTINCT FROM NEW.settings_version_at_change OR (NEW.state='published' AND(receipt.kind<>'publish' OR receipt.asset_id IS DISTINCT FROM NEW.asset_id OR receipt.asset_version IS DISTINCT FROM NEW.asset_version OR receipt.asset_sha256 IS DISTINCT FROM NEW.asset_sha256)) OR(NEW.state='retired' AND receipt.kind<>'retire') THEN RAISE EXCEPTION 'logo publication receipt changed' USING ERRCODE='23514';END IF;
 IF TG_OP='INSERT' THEN SELECT revision INTO prior_revision FROM public.agency_logo_publications WHERE agency_id=NEW.agency_id;ELSE prior_revision:=OLD.revision;END IF;
 IF NEW.revision<>COALESCE(prior_revision,0)+1 THEN RAISE EXCEPTION 'logo publication revision changed' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_agency_logo_publication_write() FROM PUBLIC;
CREATE TRIGGER agency_logo_publication_write BEFORE INSERT OR UPDATE ON agency_logo_publications FOR EACH ROW EXECUTE FUNCTION public.guard_agency_logo_publication_write();
CREATE TRIGGER agency_logo_publication_no_delete BEFORE DELETE ON agency_logo_publications FOR EACH ROW EXECUTE FUNCTION public.guard_agency_logo_immutable();
CREATE FUNCTION public.app_read_agency_logo_publication(p_member uuid,p_role text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE slot record;v integer;
BEGIN
 IF NOT public.app_lock_agency_logo_admin(p_member,p_role) THEN RAISE EXCEPTION 'logo publication access denied' USING ERRCODE='42501';END IF;
 SELECT settings_version INTO v FROM public.agencies WHERE id=public.app_current_agency();
 SELECT * INTO slot FROM public.agency_logo_publications WHERE agency_id=public.app_current_agency();
 RETURN jsonb_build_object('settingsVersion',v,'revision',COALESCE(slot.revision,0),'state',COALESCE(slot.state,'none'),'asset',CASE WHEN slot.state='published' THEN jsonb_build_object('id',slot.asset_id,'version',slot.asset_version,'sha256',slot.asset_sha256) ELSE NULL END);
END $$;
ALTER FUNCTION public.app_read_agency_logo_publication(uuid,text) OWNER TO ocs_agency_logo_intent_transition;
REVOKE ALL ON FUNCTION public.app_read_agency_logo_publication(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_read_agency_logo_publication(uuid,text) TO ocs_app;
CREATE FUNCTION public.app_resolve_agency_logo_command(p_member uuid,p_role text,p_kind text,p_key text,p_settings integer,p_asset uuid,p_version integer,p_sha text,p_cancel boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record;actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;n bigint;own bigint;command_id uuid;
BEGIN
 IF NOT public.app_lock_agency_logo_admin(p_member,p_role) THEN RETURN jsonb_build_object('state','denied');END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('publish','retire') OR p_key IS NULL OR p_key!~'^[a-f0-9]{64}$' OR p_settings IS NULL OR p_settings<1 OR p_asset IS NULL OR p_version IS NULL OR p_version<1 OR p_sha IS NULL OR p_sha!~'^[a-f0-9]{64}$' OR p_cancel IS NULL THEN RAISE EXCEPTION 'logo command reference invalid' USING ERRCODE='22023';END IF;
 SELECT * INTO item FROM public.agency_logo_commands WHERE agency_id=public.app_current_agency() AND actor_id=actor AND kind=p_kind AND key_hash=p_key;
 IF FOUND THEN
  IF item.expected_settings_version<>p_settings OR item.asset_id<>p_asset OR item.asset_version<>p_version OR item.asset_sha256<>p_sha THEN RETURN jsonb_build_object('state','conflict');END IF;
  RETURN jsonb_build_object('state',item.state,'effectApplied',item.effect_applied,'resultRevision',item.result_revision,'resultSettingsVersion',item.result_settings_version);
 END IF;
 IF NOT p_cancel THEN RETURN jsonb_build_object('state','unknown','effectApplied',NULL,'resultRevision',NULL,'resultSettingsVersion',NULL);END IF;
 SELECT count(*),count(*) FILTER(WHERE actor_id=actor) INTO n,own FROM public.agency_logo_commands WHERE agency_id=public.app_current_agency() AND state='cancelled';
 IF own>=128 THEN RETURN jsonb_build_object('state','quota_actor');END IF;IF n>=512 THEN RETURN jsonb_build_object('state','quota_agency');END IF;
 command_id:=gen_random_uuid();
 INSERT INTO public.agency_logo_commands(agency_id,id,actor_id,membership_id,role,kind,key_hash,expected_settings_version,asset_id,asset_version,asset_sha256,state,effect_applied) VALUES(public.app_current_agency(),command_id,actor,p_member,p_role,p_kind,p_key,p_settings,p_asset,p_version,p_sha,'cancelled',false);
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES(gen_random_uuid(),public.app_current_agency(),actor,'agency.logo.command_fenced','agency_logo_command',command_id,'success','{}'::jsonb,gen_random_uuid()::text);
 RETURN jsonb_build_object('state','cancelled','effectApplied',false,'resultRevision',NULL,'resultSettingsVersion',NULL);
END $$;
ALTER FUNCTION public.app_resolve_agency_logo_command(uuid,text,text,text,integer,uuid,integer,text,boolean) OWNER TO ocs_agency_logo_intent_transition;
REVOKE ALL ON FUNCTION public.app_resolve_agency_logo_command(uuid,text,text,text,integer,uuid,integer,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_resolve_agency_logo_command(uuid,text,text,text,integer,uuid,integer,text,boolean) TO ocs_app;
CREATE FUNCTION public.app_apply_agency_logo_command(p_member uuid,p_role text,p_kind text,p_key text,p_settings integer,p_asset uuid,p_version integer,p_sha text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE prior jsonb;asset record;slot record;v integer;rev integer;applied boolean;command_id uuid;eligible boolean;
BEGIN
 prior:=public.app_resolve_agency_logo_command(p_member,p_role,p_kind,p_key,p_settings,p_asset,p_version,p_sha,false);
 IF prior->>'state'<>'unknown' THEN RETURN prior;END IF;
 SELECT settings_version INTO v FROM public.agencies WHERE id=public.app_current_agency();
 IF v<>p_settings THEN RETURN jsonb_build_object('state','stale_settings');END IF;
 SELECT a.id,a.asset_version,a.content_sha256,a.byte_size,a.image_profile,a.width,a.height,j.status,t.outcome,t.asset_version AS attested_version,t.content_sha256 AS attested_sha,t.byte_size AS attested_size,t.image_profile AS attested_profile,t.width AS attested_width,t.height AS attested_height INTO asset FROM public.agency_logo_assets a JOIN public.agency_logo_scan_jobs j ON j.agency_id=a.agency_id AND j.asset_id=a.id LEFT JOIN public.agency_logo_scan_attestations t ON t.agency_id=a.agency_id AND t.asset_id=a.id WHERE a.agency_id=public.app_current_agency() AND a.id=p_asset;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','not_found');END IF;
 IF asset.asset_version<>p_version OR asset.content_sha256<>p_sha THEN RETURN jsonb_build_object('state','stale_asset');END IF;
 eligible:=COALESCE(asset.status='clean' AND asset.outcome='clean' AND asset.attested_version=asset.asset_version AND asset.attested_sha=asset.content_sha256 AND asset.attested_size=asset.byte_size AND asset.attested_profile=asset.image_profile AND asset.attested_width=asset.width AND asset.attested_height=asset.height AND asset.image_profile='ocs-agency-logo-static-png-v1',false);
 IF p_kind='publish' AND NOT eligible THEN RETURN jsonb_build_object('state','not_clean');END IF;
 SELECT * INTO slot FROM public.agency_logo_publications WHERE agency_id=public.app_current_agency();
 rev:=COALESCE(slot.revision,0);
 IF p_kind='publish' THEN applied:=NOT COALESCE(slot.state='published' AND slot.asset_id=p_asset AND slot.asset_version=p_version AND slot.asset_sha256=p_sha,false);
 ELSE
  IF slot.state='published' AND(slot.asset_id<>p_asset OR slot.asset_version<>p_version OR slot.asset_sha256<>p_sha) THEN RETURN jsonb_build_object('state','not_current');END IF;
  applied:=COALESCE(slot.state='published',false);
 END IF;
 IF applied THEN v:=v+1;rev:=rev+1;UPDATE public.agencies SET settings_version=v WHERE id=public.app_current_agency();END IF;
 command_id:=gen_random_uuid();
 INSERT INTO public.agency_logo_commands(agency_id,id,actor_id,membership_id,role,kind,key_hash,expected_settings_version,asset_id,asset_version,asset_sha256,state,effect_applied,result_revision,result_settings_version) VALUES(public.app_current_agency(),command_id,nullif(current_setting('ocs.actor_id',true),'')::uuid,p_member,p_role,p_kind,p_key,p_settings,p_asset,p_version,p_sha,'committed',applied,rev,v);
 IF applied THEN
  INSERT INTO public.agency_logo_publications(agency_id,state,revision,settings_version_at_change,asset_id,asset_version,asset_sha256,last_command_id,updated_by,updated_by_membership) VALUES(public.app_current_agency(),CASE WHEN p_kind='publish' THEN 'published' ELSE 'retired' END,rev,v,CASE WHEN p_kind='publish' THEN p_asset END,CASE WHEN p_kind='publish' THEN p_version END,CASE WHEN p_kind='publish' THEN p_sha END,command_id,nullif(current_setting('ocs.actor_id',true),'')::uuid,p_member)
  ON CONFLICT(agency_id) DO UPDATE SET state=EXCLUDED.state,revision=EXCLUDED.revision,settings_version_at_change=EXCLUDED.settings_version_at_change,asset_id=EXCLUDED.asset_id,asset_version=EXCLUDED.asset_version,asset_sha256=EXCLUDED.asset_sha256,last_command_id=EXCLUDED.last_command_id,updated_by=EXCLUDED.updated_by,updated_by_membership=EXCLUDED.updated_by_membership,updated_at=clock_timestamp();
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES(gen_random_uuid(),public.app_current_agency(),nullif(current_setting('ocs.actor_id',true),'')::uuid,CASE WHEN p_kind='publish' THEN 'agency.logo.published' ELSE 'agency.logo.retired' END,'agency_logo_command',command_id,'success','{}'::jsonb,gen_random_uuid()::text);
 END IF;
 RETURN jsonb_build_object('state','committed','effectApplied',applied,'resultRevision',rev,'resultSettingsVersion',v);
END $$;
ALTER FUNCTION public.app_apply_agency_logo_command(uuid,text,text,text,integer,uuid,integer,text) OWNER TO ocs_agency_logo_intent_transition;
REVOKE ALL ON FUNCTION public.app_apply_agency_logo_command(uuid,text,text,text,integer,uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_apply_agency_logo_command(uuid,text,text,text,integer,uuid,integer,text) TO ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_logo_publication;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT p_event_type IN ('agency.logo.published','agency.logo.retired','agency.logo.command_fenced') OR public.ocs_audit_type_before_logo_publication(p_event_type)$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_logo_publication;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT CASE WHEN p_event_type IN ('agency.logo.published','agency.logo.retired','agency.logo.command_fenced') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_logo_publication(p_event_type,p_changes) END$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_logo_publication;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT CASE WHEN p_event_type IN ('agency.logo.published','agency.logo.retired','agency.logo.command_fenced') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_logo_publication(p_event_type,p_changes) END$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_logo_publication(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_logo_publication(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_logo_publication(text,jsonb) FROM PUBLIC;
COMMENT ON TABLE agency_logo_commands IS 'Immutable actor-owned command receipts and future fences, also the applied publication history. No FK to asset, no payload or approved independent purge/TTL. Recovery never re-applies an older published pointer.';
COMMENT ON TABLE agency_logo_publications IS 'Private versioned agency logo pointer. Does not expose bytes or imply HTTP/public/provider readiness. Retirement clears pointer only, never destroys the asset or its spent nonces.';
COMMIT;
