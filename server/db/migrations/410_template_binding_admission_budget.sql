BEGIN;
-- Local technical ceilings only; replay and observation do not admit a new row.
CREATE FUNCTION public.template_binding_admission_budget(p_draft uuid,p_bind boolean) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE n bigint; own bigint;
BEGIN
 IF public.app_current_agency() IS NULL OR nullif(current_setting('ocs.actor_id',true),'') IS NULL OR p_draft IS NULL OR p_bind IS NULL THEN RETURN 'invalid';END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN 'isolation';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('template-binding-budget:'||public.app_current_agency()::text,0));
 IF p_bind THEN
  SELECT count(*),count(*) FILTER(WHERE draft_id=p_draft) INTO n,own FROM public.template_source_bindings WHERE agency_id=public.app_current_agency();
  IF own>=64 THEN RETURN 'quota_history';END IF;
  IF n>=256 THEN RETURN 'quota_bindings';END IF;
 END IF;
 SELECT count(*),count(*) FILTER(WHERE actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid) INTO n,own FROM public.template_source_binding_intents WHERE agency_id=public.app_current_agency();
 IF own>=128 THEN RETURN 'quota_intents_actor';END IF;
 IF n>=512 THEN RETURN 'quota_intents_agency';END IF;
 RETURN 'eligible';
END $$;
ALTER FUNCTION public.template_binding_admission_budget(uuid,boolean) OWNER TO ocs_template_binding_transition;
REVOKE ALL ON FUNCTION public.template_binding_admission_budget(uuid,boolean) FROM PUBLIC,ocs_app,ocs_scanner;
CREATE FUNCTION public.app_check_template_binding_budget(p_member uuid,p_role text,p_draft uuid,p_bind boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.app_lock_template_source_asset_authority(p_member,p_role) THEN RETURN 'denied';END IF;
 RETURN public.template_binding_admission_budget(p_draft,p_bind);
END $$;
ALTER FUNCTION public.app_check_template_binding_budget(uuid,text,uuid,boolean) OWNER TO ocs_template_binding_transition;
REVOKE ALL ON FUNCTION public.app_check_template_binding_budget(uuid,text,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_check_template_binding_budget(uuid,text,uuid,boolean) TO ocs_app;
CREATE FUNCTION public.guard_template_binding_admission() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE actor uuid; target uuid; binding boolean; state text;
BEGIN
 binding:=TG_TABLE_NAME='template_source_bindings';
 IF binding THEN actor:=NEW.created_by;target:=NEW.draft_id;ELSE actor:=NEW.actor_id;target:=NEW.draft_id;END IF;
 IF current_user<>'ocs_template_binding_transition' OR NEW.agency_id IS DISTINCT FROM public.app_current_agency() OR actor IS DISTINCT FROM nullif(current_setting('ocs.actor_id',true),'')::uuid THEN RAISE EXCEPTION 'binding admission authority unavailable' USING ERRCODE='42501';END IF;
 state:=public.template_binding_admission_budget(target,binding);
 IF state<>'eligible' THEN RAISE EXCEPTION 'binding admission budget unavailable' USING ERRCODE='23514',DETAIL=state;END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_template_binding_admission() FROM PUBLIC;
CREATE TRIGGER template_source_binding_budget BEFORE INSERT ON template_source_bindings FOR EACH ROW EXECUTE FUNCTION public.guard_template_binding_admission();
CREATE TRIGGER template_source_binding_intent_budget BEFORE INSERT ON template_source_binding_intents FOR EACH ROW EXECUTE FUNCTION public.guard_template_binding_admission();
CREATE OR REPLACE FUNCTION public.app_template_binding_outcome(p_member uuid,p_role text,p_key text,p_draft uuid,p_version integer,p_cancel boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; digest text; budget text;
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
 budget:=public.template_binding_admission_budget(p_draft,false);IF budget<>'eligible' THEN RETURN jsonb_build_object('state',budget);END IF;
 INSERT INTO public.template_source_binding_intents(agency_id,actor_id,key_hash,draft_id,expected_version,state) VALUES(public.app_current_agency(),nullif(current_setting('ocs.actor_id',true),'')::uuid,p_key,p_draft,p_version,'cancelled');
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES(gen_random_uuid(),public.app_current_agency(),nullif(current_setting('ocs.actor_id',true),'')::uuid,'agency.document_template_source.binding_cancelled','agency_document_template_draft',p_draft,'success','{}',gen_random_uuid()::text);
 RETURN jsonb_build_object('state','cancelled');
END $$;
ALTER FUNCTION public.app_template_binding_outcome(uuid,text,text,uuid,integer,boolean) OWNER TO ocs_template_binding_transition;
REVOKE ALL ON FUNCTION public.app_template_binding_outcome(uuid,text,text,uuid,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_template_binding_outcome(uuid,text,text,uuid,integer,boolean) TO ocs_app;
CREATE OR REPLACE FUNCTION public.app_bind_template_source(p_member uuid,p_role text,p_key text,p_ref jsonb,p_mappings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE budget text; outcome jsonb; proof record; parent record; intent record; request_digest text; binding_id uuid; bound_ref jsonb; binding_digest text; actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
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
 budget:=public.template_binding_admission_budget((p_ref->>'draftId')::uuid,true);IF budget<>'eligible' THEN RETURN jsonb_build_object('state',budget);END IF;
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
COMMIT;
