BEGIN;
CREATE TABLE public.document_family_worker_checkpoints (
 agency_id uuid NOT NULL REFERENCES agencies(id),id uuid NOT NULL,deployment_id uuid NOT NULL,worker_runtime_id uuid NOT NULL,mode text NOT NULL CHECK(mode IN('execute','reconcile')),
 revision bigint NOT NULL CHECK(revision>0),after_id uuid,round bigint NOT NULL CHECK(round BETWEEN 0 AND 9007199254740990),
 lease_id uuid NOT NULL,lease_generation bigint NOT NULL CHECK(lease_generation BETWEEN 1 AND 9007199254740991),deployment_generation bigint NOT NULL CHECK(deployment_generation BETWEEN 1 AND 9007199254740991),
 worker_actor_id uuid NOT NULL CHECK(worker_actor_id='00000000-0000-4000-8000-000000000019'),recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()CHECK(isfinite(recorded_at)),
 PRIMARY KEY(agency_id,id),UNIQUE(agency_id,deployment_id,worker_runtime_id,mode,revision)
);
ALTER TABLE public.document_family_worker_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_family_worker_checkpoints FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.document_family_worker_checkpoints USING(agency_id=app_current_agency())WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.document_family_worker_checkpoints FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.document_family_worker_checkpoints FOR EACH ROW EXECUTE FUNCTION public.guard_document_family_proposal_immutable();
CREATE FUNCTION public.app_family_checkpoint_projection(r public.document_family_worker_checkpoints)RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('kind','ocs-family-checkpoint-record-v1','agencyId',r.agency_id,'deploymentId',r.deployment_id,'workerRuntimeId',r.worker_runtime_id,'mode',r.mode,'id',r.id,'revision',r.revision::text,'cursor',jsonb_build_object('kind','ocs-family-scheduler-cursor-v1','agencyId',r.agency_id,'mode',r.mode,'afterId',r.after_id,'round',r.round),'leaseId',r.lease_id,'leaseGeneration',r.lease_generation,'deploymentGeneration',r.deployment_generation,'recordedAt',to_char(r.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))END
$$;
CREATE FUNCTION public.app_lock_document_family_checkpoint(p_agency uuid,p_deployment uuid,p_runtime uuid,p_mode text,p_resource text)RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM public.app_family_consent_worker_admit(p_agency);
 IF p_deployment IS NULL OR p_runtime IS NULL OR p_mode IS NULL OR p_mode NOT IN('execute','reconcile')THEN RAISE EXCEPTION 'Invalid checkpoint scope' USING ERRCODE='22023';END IF;
 IF public.app_document_blob_retention_worker_runtime_database_matches(p_agency,p_resource)IS DISTINCT FROM true THEN RAISE EXCEPTION 'Checkpoint database mismatch' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_checkpoint:'||p_deployment::text||':'||p_runtime::text||':'||p_mode,0));
END $$;
CREATE FUNCTION public.app_read_document_family_checkpoint(p_agency uuid,p_deployment uuid,p_runtime uuid,p_mode text,p_resource text)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_worker_checkpoints%ROWTYPE;
BEGIN
 PERFORM public.app_family_consent_worker_admit(p_agency);
 IF p_deployment IS NULL OR p_runtime IS NULL OR p_mode IS NULL OR p_mode NOT IN('execute','reconcile')THEN RAISE EXCEPTION 'Invalid checkpoint scope' USING ERRCODE='22023';END IF;
 IF public.app_document_blob_retention_worker_runtime_database_matches(p_agency,p_resource)IS DISTINCT FROM true THEN RAISE EXCEPTION 'Checkpoint database mismatch' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.document_family_worker_checkpoints WHERE agency_id=p_agency AND deployment_id=p_deployment AND worker_runtime_id=p_runtime AND mode=p_mode ORDER BY revision DESC LIMIT 1;
 RETURN public.app_family_checkpoint_projection(r);
END $$;
CREATE FUNCTION public.app_save_document_family_checkpoint(p_agency uuid,p_deployment uuid,p_runtime uuid,p_mode text,p_resource text,p_expected bigint,p_after uuid,p_round bigint,p_lease uuid,p_generation bigint,p_deployment_generation bigint,p_id uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE prior public.document_family_worker_checkpoints%ROWTYPE;r public.document_family_worker_checkpoints%ROWTYPE;version bigint;previous_round bigint;previous_after uuid;
BEGIN
 PERFORM public.app_lock_document_family_checkpoint(p_agency,p_deployment,p_runtime,p_mode,p_resource);
 IF p_expected IS NULL OR p_expected<0 OR p_expected=9223372036854775807 OR p_round IS NULL OR p_round NOT BETWEEN 0 AND 9007199254740990 OR p_lease IS NULL OR p_id IS NULL OR p_generation IS NULL OR p_generation NOT BETWEEN 1 AND 9007199254740991 OR p_deployment_generation IS NULL OR p_deployment_generation NOT BETWEEN 1 AND 9007199254740991 THEN RAISE EXCEPTION 'Invalid checkpoint write' USING ERRCODE='22023';END IF;
 SELECT * INTO prior FROM public.document_family_worker_checkpoints WHERE agency_id=p_agency AND deployment_id=p_deployment AND worker_runtime_id=p_runtime AND mode=p_mode ORDER BY revision DESC LIMIT 1;
 version:=COALESCE(prior.revision,0);previous_round:=COALESCE(prior.round,0);previous_after:=prior.after_id;
 IF version<>p_expected THEN RAISE EXCEPTION 'Checkpoint revision changed' USING ERRCODE='40001';END IF;
 IF NOT((p_round=previous_round AND p_after IS NOT NULL AND(previous_after IS NULL OR p_after>previous_after))OR(p_round=(previous_round+1)%9007199254740991 AND p_after IS NULL))THEN RAISE EXCEPTION 'Checkpoint did not advance' USING ERRCODE='40001';END IF;
 IF prior.id IS NOT NULL AND(p_deployment_generation<prior.deployment_generation OR(p_lease=prior.lease_id AND p_generation<prior.lease_generation))THEN RAISE EXCEPTION 'Checkpoint fence changed' USING ERRCODE='40001';END IF;
 INSERT INTO public.document_family_worker_checkpoints(agency_id,id,deployment_id,worker_runtime_id,mode,revision,after_id,round,lease_id,lease_generation,deployment_generation,worker_actor_id)VALUES(p_agency,p_id,p_deployment,p_runtime,p_mode,version+1,p_after,p_round,p_lease,p_generation,p_deployment_generation,'00000000-0000-4000-8000-000000000019')RETURNING * INTO r;
 RETURN public.app_family_checkpoint_projection(r);
END $$;
REVOKE ALL ON FUNCTION public.app_family_checkpoint_projection(public.document_family_worker_checkpoints),public.app_lock_document_family_checkpoint(uuid,uuid,uuid,text,text),public.app_read_document_family_checkpoint(uuid,uuid,uuid,text,text),public.app_save_document_family_checkpoint(uuid,uuid,uuid,text,text,bigint,uuid,bigint,uuid,bigint,bigint,uuid)FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_lock_document_family_checkpoint(uuid,uuid,uuid,text,text),public.app_read_document_family_checkpoint(uuid,uuid,uuid,text,text),public.app_save_document_family_checkpoint(uuid,uuid,uuid,text,text,bigint,uuid,bigint,uuid,bigint,bigint,uuid)TO ocs_document_blob_retention_worker;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)RENAME TO ocs_audit_type_before_family_checkpoint;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT p_event_type='document.family_checkpoint.saved' OR public.ocs_audit_type_before_family_checkpoint(p_event_type)$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_family_checkpoint(text)FROM PUBLIC;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb)RENAME TO ocs_audit_shape_before_family_checkpoint;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT CASE WHEN p_event_type='document.family_checkpoint.saved'THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_family_checkpoint(p_event_type,p_changes)END$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)RENAME TO ocs_audit_changes_before_family_checkpoint;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT CASE WHEN p_event_type='document.family_checkpoint.saved'THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_family_checkpoint(p_event_type,p_changes)END$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_shape_before_family_checkpoint(text,jsonb),public.ocs_audit_changes_before_family_checkpoint(text,jsonb)FROM PUBLIC;
CREATE FUNCTION public.audit_family_checkpoint()RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$BEGIN INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)VALUES(gen_random_uuid(),NEW.agency_id,NEW.worker_actor_id,'document.family_checkpoint.saved','document_family_worker_checkpoint',NEW.id,'success','{}'::jsonb,gen_random_uuid());RETURN NEW;END$$;
REVOKE ALL ON FUNCTION public.audit_family_checkpoint()FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER audit_fact AFTER INSERT ON public.document_family_worker_checkpoints FOR EACH ROW EXECUTE FUNCTION public.audit_family_checkpoint();
COMMIT;
