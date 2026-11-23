BEGIN;
CREATE ROLE ocs_template_binding_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_template_binding_transition;
GRANT EXECUTE ON FUNCTION public.app_current_agency(),public.app_lock_template_source_asset_authority(uuid,text),public.app_read_template_source_profile(uuid,text,uuid,integer,uuid,integer,integer,text,text,text,text) TO ocs_template_binding_transition;
ALTER TABLE agency_document_template_drafts ADD COLUMN render_mode text NOT NULL DEFAULT 'text-v1' CHECK(render_mode IN ('text-v1','acroform-text-v1'));
ALTER TABLE agency_document_template_drafts ADD COLUMN source_binding_id uuid;
CREATE TABLE template_source_bindings (
 agency_id uuid NOT NULL,
 id uuid NOT NULL,
 draft_id uuid NOT NULL,
 base_version integer NOT NULL CHECK(base_version>0),
 template_version integer NOT NULL CHECK(template_version=base_version+1),
 asset_id uuid NOT NULL,
 reference jsonb NOT NULL,
 field_mappings jsonb NOT NULL CHECK(jsonb_typeof(field_mappings)='array' AND jsonb_array_length(field_mappings)<=100),
 binding_sha256 char(64) NOT NULL CHECK(binding_sha256=encode(sha256(convert_to(jsonb_build_object('reference',reference,'mappings',field_mappings)::text,'UTF8')),'hex')),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),
 UNIQUE(agency_id,draft_id,id),
 UNIQUE(agency_id,draft_id,template_version),
 FOREIGN KEY(agency_id,draft_id) REFERENCES agency_document_template_drafts(agency_id,id),
 FOREIGN KEY(agency_id,asset_id) REFERENCES template_source_profile_inventories(agency_id,asset_id),
 CHECK(reference->>'draftId'=draft_id::text AND reference->>'assetId'=asset_id::text AND (reference->>'templateVersion')::integer=template_version)
);
CREATE TABLE template_source_binding_intents (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 draft_id uuid NOT NULL,
 expected_version integer NOT NULL CHECK(expected_version>0),
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 binding_id uuid,
 result_version integer,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash),
 CHECK((state='committed' AND request_hash ~ '^[a-f0-9]{64}$' AND request_hash IS NOT NULL AND binding_id IS NOT NULL AND result_version IS NOT NULL AND result_version=expected_version+1)
 OR(state='cancelled' AND request_hash IS NULL AND binding_id IS NULL AND result_version IS NULL))
);
ALTER TABLE agency_document_template_drafts ADD CONSTRAINT template_source_binding_pointer FOREIGN KEY(agency_id,id,source_binding_id) REFERENCES template_source_bindings(agency_id,draft_id,id);
ALTER TABLE agency_document_template_drafts ADD CHECK((render_mode='text-v1' AND source_binding_id IS NULL) OR(render_mode='acroform-text-v1' AND source_binding_id IS NOT NULL));
ALTER TABLE template_source_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_source_bindings FORCE ROW LEVEL SECURITY;
CREATE POLICY template_source_binding_tenant ON template_source_bindings USING(agency_id=app_current_agency());
ALTER TABLE template_source_binding_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_source_binding_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY template_source_binding_intent_tenant ON template_source_binding_intents USING(agency_id=app_current_agency());
REVOKE ALL ON template_source_bindings,template_source_binding_intents FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT,INSERT ON template_source_bindings,template_source_binding_intents TO ocs_template_binding_transition;
GRANT SELECT ON agency_document_template_drafts TO ocs_template_binding_transition;
GRANT UPDATE(field_mappings,version,render_mode,source_binding_id,updated_by,updated_at) ON agency_document_template_drafts TO ocs_template_binding_transition;
GRANT INSERT(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) ON audit_events TO ocs_template_binding_transition;
CREATE TRIGGER template_source_binding_immutable BEFORE UPDATE OR DELETE ON template_source_bindings FOR EACH ROW EXECUTE FUNCTION public.guard_template_source_scan_attestation();
CREATE TRIGGER template_source_binding_intent_immutable BEFORE UPDATE OR DELETE ON template_source_binding_intents FOR EACH ROW EXECUTE FUNCTION public.guard_template_source_scan_attestation();
CREATE FUNCTION public.guard_template_source_binding_parent() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.render_mode<>'text-v1' OR NEW.source_binding_id IS NOT NULL THEN RAISE EXCEPTION 'new template requires a separate source binding' USING ERRCODE='42501';END IF;
 ELSE
  IF (NEW.render_mode IS DISTINCT FROM OLD.render_mode OR NEW.source_binding_id IS DISTINCT FROM OLD.source_binding_id) AND current_user<>'ocs_template_binding_transition'
  THEN RAISE EXCEPTION 'source binding transition required' USING ERRCODE='42501';END IF;
  IF OLD.render_mode='acroform-text-v1' AND current_user<>'ocs_template_binding_transition'
  AND NOT(NEW.status='archived' AND NEW.name=OLD.name AND NEW.document_type=OLD.document_type AND NEW.content=OLD.content AND NEW.field_mappings=OLD.field_mappings)
  THEN RAISE EXCEPTION 'source template changes require a new reviewed binding' USING ERRCODE='23514';END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_template_source_binding_parent() FROM PUBLIC;
CREATE TRIGGER template_source_binding_parent_guard BEFORE INSERT OR UPDATE ON agency_document_template_drafts FOR EACH ROW EXECUTE FUNCTION public.guard_template_source_binding_parent();

CREATE FUNCTION public.app_template_binding_mapping_safe(p_mappings jsonb,p_inventory jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE m jsonb; f jsonb; names text[]:=ARRAY[]::text[];
BEGIN
 IF p_mappings IS NULL OR jsonb_typeof(p_mappings)<>'array' OR jsonb_array_length(p_mappings)>100 OR octet_length(p_mappings::text)>32768 THEN RETURN false;END IF;
 FOR m IN SELECT value FROM jsonb_array_elements(p_mappings) LOOP
  IF jsonb_typeof(m)<>'object' THEN RETURN false;END IF;
  IF m-ARRAY['pdfField','sourceField']<>'{}' OR NOT(m ?& ARRAY['pdfField','sourceField']) OR jsonb_typeof(m->'pdfField')<>'string' OR jsonb_typeof(m->'sourceField')<>'string'
  OR NOT(m->>'sourceField'=ANY(ARRAY['agency.name','client.name','claim.number','claim.lossDate','claim.lossType','claim.region'])) OR lower(m->>'pdfField')=ANY(names)
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_inventory->'fields') v WHERE v->>'name'=m->>'pdfField') THEN RETURN false;END IF;
  names:=array_append(names,lower(m->>'pdfField'));
 END LOOP;
 FOR f IN SELECT value FROM jsonb_array_elements(p_inventory->'fields') LOOP
  IF f->'required'='true'::jsonb AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_mappings) v WHERE v->>'pdfField'=f->>'name') THEN RETURN false;END IF;
 END LOOP;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.app_template_binding_mapping_safe(jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_template_binding_mapping_safe(jsonb,jsonb) TO ocs_template_binding_transition;
CREATE FUNCTION public.template_binding_projection(p_id uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('id',b.id,'templateVersion',b.template_version,'reference',b.reference,'fieldMappings',b.field_mappings,'bindingSha256',b.binding_sha256) FROM public.template_source_bindings b WHERE b.agency_id=public.app_current_agency() AND b.id=p_id
$$;
ALTER FUNCTION public.template_binding_projection(uuid) OWNER TO ocs_template_binding_transition;
REVOKE ALL ON FUNCTION public.template_binding_projection(uuid) FROM PUBLIC;
CREATE FUNCTION public.app_template_binding_outcome(p_member uuid,p_role text,p_key text,p_draft uuid,p_version integer,p_cancel boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; digest text;
BEGIN
 IF NOT public.app_lock_template_source_asset_authority(p_member,p_role) THEN RAISE EXCEPTION 'binding authority unavailable' USING ERRCODE='42501';END IF;
 IF p_key IS NULL OR p_key!~'^[a-f0-9]{64}$' OR p_draft IS NULL OR p_version IS NULL OR p_version<1 OR p_cancel IS NULL THEN RAISE EXCEPTION 'binding outcome invalid' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(public.app_current_agency()::text||':'||current_setting('ocs.actor_id')||':source-binding:'||p_key,0));
 SELECT * INTO item FROM public.template_source_binding_intents i WHERE i.agency_id=public.app_current_agency() AND i.actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid AND i.key_hash=p_key;
 IF FOUND THEN
  IF item.draft_id<>p_draft OR item.expected_version<>p_version THEN RETURN jsonb_build_object('state','conflict');END IF;
  IF item.state='cancelled' THEN RETURN jsonb_build_object('state','cancelled');END IF;
  SELECT b.binding_sha256 INTO digest FROM public.template_source_bindings b WHERE b.agency_id=item.agency_id AND b.id=item.binding_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','committed_unavailable');END IF;
  RETURN jsonb_build_object('state','committed','bindingId',item.binding_id,'templateVersion',item.result_version,'bindingSha256',digest);
 END IF;
 IF NOT p_cancel THEN RETURN jsonb_build_object('state','unknown');END IF;
 INSERT INTO public.template_source_binding_intents(agency_id,actor_id,key_hash,draft_id,expected_version,state) VALUES(public.app_current_agency(),nullif(current_setting('ocs.actor_id',true),'')::uuid,p_key,p_draft,p_version,'cancelled');
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES(gen_random_uuid(),public.app_current_agency(),nullif(current_setting('ocs.actor_id',true),'')::uuid,'agency.document_template_source.binding_cancelled','agency_document_template_draft',p_draft,'success','{}',gen_random_uuid()::text);
 RETURN jsonb_build_object('state','cancelled');
END $$;
ALTER FUNCTION public.app_template_binding_outcome(uuid,text,text,uuid,integer,boolean) OWNER TO ocs_template_binding_transition;
REVOKE ALL ON FUNCTION public.app_template_binding_outcome(uuid,text,text,uuid,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_template_binding_outcome(uuid,text,text,uuid,integer,boolean) TO ocs_app;
CREATE FUNCTION public.app_bind_template_source(p_member uuid,p_role text,p_key text,p_ref jsonb,p_mappings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE outcome jsonb; proof record; parent record; intent record; request_digest text; binding_id uuid; bound_ref jsonb; binding_digest text; actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
BEGIN
 IF p_ref IS NULL OR p_ref->>'inventorySha256' IS NULL OR (p_ref->>'inventorySha256')!~'^[a-f0-9]{64}$' OR jsonb_typeof(p_ref)<>'object' OR p_ref-ARRAY['draftId','templateVersion','assetId','sourceTemplateVersion','sourceVersion','sha256','rendererProfile','inspectorVersion','inventorySha256']<>'{}' OR NOT(p_ref ?& ARRAY['draftId','templateVersion','assetId','sourceTemplateVersion','sourceVersion','sha256','rendererProfile','inspectorVersion','inventorySha256']) THEN RAISE EXCEPTION 'binding reference invalid' USING ERRCODE='22023';END IF;
 outcome:=public.app_template_binding_outcome(p_member,p_role,p_key,(p_ref->>'draftId')::uuid,(p_ref->>'templateVersion')::integer,false);
 request_digest:=encode(sha256(convert_to(jsonb_build_object('reference',p_ref,'mappings',p_mappings)::text,'UTF8')),'hex');
 IF outcome->>'state' IN ('cancelled','conflict','committed_unavailable') THEN RETURN outcome;END IF;
 IF outcome->>'state'='committed' THEN
  SELECT * INTO intent FROM public.template_source_binding_intents i WHERE i.agency_id=public.app_current_agency() AND i.actor_id=actor AND i.key_hash=p_key;
  IF intent.request_hash<>request_digest THEN RETURN jsonb_build_object('state','conflict');END IF;
  RETURN jsonb_build_object('state','committed','binding',public.template_binding_projection(intent.binding_id));
 END IF;
 SELECT * INTO parent FROM public.agency_document_template_drafts d WHERE d.agency_id=public.app_current_agency() AND d.id=(p_ref->>'draftId')::uuid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','not_found');END IF;
 IF parent.version<>(p_ref->>'templateVersion')::integer OR parent.version>=2147483647 OR parent.status<>'draft' THEN RETURN jsonb_build_object('state','stale');END IF;
 SELECT * INTO proof FROM public.app_read_template_source_profile(p_member,p_role,parent.id,parent.version,(p_ref->>'assetId')::uuid,(p_ref->>'sourceTemplateVersion')::integer,(p_ref->>'sourceVersion')::integer,p_ref->>'sha256',p_ref->>'rendererProfile',p_ref->>'inspectorVersion',p_ref->>'inventorySha256');
 IF proof.state<>'eligible' THEN RETURN jsonb_build_object('state',proof.state);END IF;
 IF NOT public.app_template_binding_mapping_safe(p_mappings,proof.inventory) THEN RETURN jsonb_build_object('state','invalid_mapping');END IF;
 binding_id:=gen_random_uuid();bound_ref:=p_ref||jsonb_build_object('templateVersion',parent.version+1);binding_digest:=encode(sha256(convert_to(jsonb_build_object('reference',bound_ref,'mappings',p_mappings)::text,'UTF8')),'hex');
 INSERT INTO public.template_source_bindings(agency_id,id,draft_id,base_version,template_version,asset_id,reference,field_mappings,binding_sha256,created_by) VALUES(public.app_current_agency(),binding_id,parent.id,parent.version,parent.version+1,(p_ref->>'assetId')::uuid,bound_ref,p_mappings,binding_digest,actor);
 UPDATE public.agency_document_template_drafts SET render_mode='acroform-text-v1',source_binding_id=binding_id,field_mappings=p_mappings,version=parent.version+1,updated_by=actor,updated_at=clock_timestamp() WHERE agency_id=public.app_current_agency() AND id=parent.id;
 INSERT INTO public.template_source_binding_intents(agency_id,actor_id,key_hash,draft_id,expected_version,state,request_hash,binding_id,result_version) VALUES(public.app_current_agency(),actor,p_key,parent.id,parent.version,'committed',request_digest,binding_id,parent.version+1);
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES(gen_random_uuid(),public.app_current_agency(),actor,'agency.document_template_source.bound','agency_document_template_draft',parent.id,'success','{}',gen_random_uuid()::text);
 RETURN jsonb_build_object('state','committed','binding',public.template_binding_projection(binding_id));
END $$;
ALTER FUNCTION public.app_bind_template_source(uuid,text,text,jsonb,jsonb) OWNER TO ocs_template_binding_transition;
REVOKE ALL ON FUNCTION public.app_bind_template_source(uuid,text,text,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_bind_template_source(uuid,text,text,jsonb,jsonb) TO ocs_app;
CREATE FUNCTION public.app_load_template_binding(p_member uuid,p_role text,p_draft uuid,p_version integer,p_binding uuid,p_sha text)
RETURNS TABLE(state text,binding jsonb,storage_key text,byte_size integer,inventory jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE parent record; item record; proof record;
BEGIN
 IF NOT public.app_lock_template_source_asset_authority(p_member,p_role) THEN RAISE EXCEPTION 'binding authority unavailable' USING ERRCODE='42501';END IF;
 IF p_draft IS NULL OR p_binding IS NULL OR p_version IS NULL OR p_version<1 OR p_sha IS NULL OR p_sha!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'binding load invalid' USING ERRCODE='22023';END IF;
 SELECT * INTO parent FROM public.agency_document_template_drafts d WHERE d.agency_id=public.app_current_agency() AND d.id=p_draft FOR SHARE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb,NULL::text,NULL::integer,NULL::jsonb;RETURN;END IF;
 IF parent.version<>p_version OR parent.status<>'draft' OR parent.render_mode<>'acroform-text-v1' OR parent.source_binding_id IS DISTINCT FROM p_binding THEN RETURN QUERY SELECT 'stale'::text,NULL::jsonb,NULL::text,NULL::integer,NULL::jsonb;RETURN;END IF;
 SELECT * INTO item FROM public.template_source_bindings b WHERE b.agency_id=public.app_current_agency() AND b.id=p_binding AND b.draft_id=p_draft AND b.template_version=p_version;
 IF NOT FOUND OR item.binding_sha256<>p_sha OR item.field_mappings IS DISTINCT FROM parent.field_mappings OR item.binding_sha256<>encode(sha256(convert_to(jsonb_build_object('reference',item.reference,'mappings',item.field_mappings)::text,'UTF8')),'hex') THEN RETURN QUERY SELECT 'stale'::text,NULL::jsonb,NULL::text,NULL::integer,NULL::jsonb;RETURN;END IF;
 SELECT * INTO proof FROM public.app_read_template_source_profile(p_member,p_role,p_draft,p_version,(item.reference->>'assetId')::uuid,(item.reference->>'sourceTemplateVersion')::integer,(item.reference->>'sourceVersion')::integer,item.reference->>'sha256',item.reference->>'rendererProfile',item.reference->>'inspectorVersion',item.reference->>'inventorySha256');
 RETURN QUERY SELECT proof.state,CASE WHEN proof.state='eligible' THEN public.template_binding_projection(p_binding) END,proof.storage_key,proof.byte_size,proof.inventory;
END $$;
ALTER FUNCTION public.app_load_template_binding(uuid,text,uuid,integer,uuid,text) OWNER TO ocs_template_binding_transition;
REVOKE ALL ON FUNCTION public.app_load_template_binding(uuid,text,uuid,integer,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_load_template_binding(uuid,text,uuid,integer,uuid,text) TO ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_template_binding;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT p_event_type=ANY(ARRAY['agency.document_template_source.bound','agency.document_template_source.binding_cancelled']) OR public.ocs_audit_type_before_template_binding(p_event_type) $$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_template_binding;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type=ANY(ARRAY['agency.document_template_source.bound','agency.document_template_source.binding_cancelled']) THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_template_binding(p_event_type,p_changes) END $$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_template_binding;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type=ANY(ARRAY['agency.document_template_source.bound','agency.document_template_source.binding_cancelled']) THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_template_binding(p_event_type,p_changes) END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_template_binding(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_template_binding(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_template_binding(text,jsonb) FROM PUBLIC;
COMMIT;
