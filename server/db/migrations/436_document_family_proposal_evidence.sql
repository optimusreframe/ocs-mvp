BEGIN;
GRANT EXECUTE ON FUNCTION public.app_read_document_family_retention_inventory(uuid,uuid,integer) TO ocs_backup_retention_guard;
CREATE TABLE document_family_proposal_evidence (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 id uuid NOT NULL,
 document_id uuid NOT NULL,
 recorded_actor_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 proposal jsonb NOT NULL CHECK(jsonb_typeof(proposal)='object' AND pg_column_size(proposal)<=16777216),
 PRIMARY KEY(agency_id,id),
 FOREIGN KEY(agency_id,document_id) REFERENCES documents(agency_id,id) ON DELETE RESTRICT,
 CHECK(proposal->>'kind'='ocs-document-family-retention-proposal-v1'
  AND proposal->'private'='true'::jsonb AND proposal->'executionAllowed'='false'::jsonb
  AND proposal->'durableAuthorization'='false'::jsonb AND proposal->'retentionStartApproved'='false'::jsonb
  AND proposal->'objectVersionsAreObservations'='true'::jsonb
  AND proposal->>'agencyId'=agency_id::text AND proposal->>'documentId'=document_id::text)
);
ALTER TABLE document_family_proposal_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_family_proposal_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY document_family_proposal_tenant ON document_family_proposal_evidence
 USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON document_family_proposal_evidence FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT SELECT,INSERT ON document_family_proposal_evidence TO ocs_backup_retention_guard;
CREATE FUNCTION public.guard_document_family_proposal_immutable() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'Document family proposal evidence is immutable' USING ERRCODE='42501'; END $$;
REVOKE ALL ON FUNCTION public.guard_document_family_proposal_immutable() FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker;
CREATE TRIGGER document_family_proposal_immutable BEFORE UPDATE OR DELETE ON document_family_proposal_evidence
 FOR EACH ROW EXECUTE FUNCTION public.guard_document_family_proposal_immutable();

CREATE FUNCTION public.app_record_document_family_proposal(p_agency_id uuid,p_document_id uuid,p_id uuid,p_proposal jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE inventory jsonb; saved public.document_family_proposal_evidence%ROWTYPE; item jsonb; expected jsonb; requirements jsonb; actor uuid;
BEGIN
 -- Existing inventory validates tenant, active login mapping/actor, agency and isolation and obtains the class/parent fence.
 inventory:=public.app_read_document_family_retention_inventory(p_agency_id,p_document_id,10000);
 IF inventory IS NULL THEN RETURN NULL; END IF;
 IF p_id IS NULL OR p_proposal IS NULL OR jsonb_typeof(p_proposal)<>'object' OR pg_column_size(p_proposal)>16777216
  OR (p_proposal - ARRAY['kind','private','executionAllowed','agencyId','documentId','storageResourceId','status','reason','inventoryFingerprint','inventory','knownObjectCount','objects','retentionStartApproved','durableAuthorization','objectVersionsAreObservations','reviewRequirements','proposalFingerprint'])<>'{}'::jsonb
  OR NOT(p_proposal ?& ARRAY['kind','private','executionAllowed','agencyId','documentId','storageResourceId','status','reason','inventoryFingerprint','inventory','knownObjectCount','objects','retentionStartApproved','durableAuthorization','objectVersionsAreObservations','reviewRequirements','proposalFingerprint'])
  OR p_proposal->>'kind' IS DISTINCT FROM 'ocs-document-family-retention-proposal-v1'
  OR p_proposal->'private' IS DISTINCT FROM 'true'::jsonb OR p_proposal->'executionAllowed' IS DISTINCT FROM 'false'::jsonb
  OR p_proposal->'durableAuthorization' IS DISTINCT FROM 'false'::jsonb OR p_proposal->'retentionStartApproved' IS DISTINCT FROM 'false'::jsonb
  OR p_proposal->'objectVersionsAreObservations' IS DISTINCT FROM 'true'::jsonb
  OR p_proposal->>'agencyId' IS DISTINCT FROM p_agency_id::text OR p_proposal->>'documentId' IS DISTINCT FROM p_document_id::text
  OR jsonb_typeof(p_proposal->'storageResourceId') IS DISTINCT FROM 'string' OR length(p_proposal->>'storageResourceId') NOT BETWEEN 1 AND 512
  OR COALESCE(p_proposal->>'inventoryFingerprint','') !~ '^[a-f0-9]{64}$' OR COALESCE(p_proposal->>'proposalFingerprint','') !~ '^[a-f0-9]{64}$'
  OR jsonb_typeof(p_proposal->'objects') IS DISTINCT FROM 'array' OR jsonb_typeof(p_proposal->'reviewRequirements') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_proposal->'inventory') IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Invalid family proposal evidence' USING ERRCODE='22023';
 END IF;
 -- Replays are evidence of the original observation, never a newly current authorization.
 SELECT * INTO saved FROM public.document_family_proposal_evidence WHERE agency_id=p_agency_id AND id=p_id;
 IF FOUND THEN
  IF saved.document_id<>p_document_id OR saved.proposal<>p_proposal THEN RAISE EXCEPTION 'Family proposal identity conflict' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('id',saved.id,'documentId',saved.document_id,'recordedActorId',saved.recorded_actor_id,'recordedAt',saved.recorded_at,'proposal',saved.proposal,'inventoryCurrent',saved.proposal->'inventory'=inventory);
 END IF;
 IF p_proposal->'inventory' IS DISTINCT FROM inventory THEN RAISE EXCEPTION 'Family inventory changed' USING ERRCODE='40001'; END IF;
 requirements:='["retention_start_approval","metadata_lineage_disposition","durable_authorization_and_receipts"]'::jsonb;
 IF inventory->'policy'->'approved' IS DISTINCT FROM 'true'::jsonb THEN requirements:=requirements||'"policy_unapproved"'::jsonb; END IF;
 IF COALESCE((inventory->'activeHolds'->>'document_blob')::bigint,0)>0 OR COALESCE((inventory->'activeHolds'->>'document_metadata')::bigint,0)>0 THEN requirements:=requirements||'"active_document_holds"'::jsonb; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(inventory->'objects') x WHERE (x->>'foreignCurrentDocumentCount')::bigint+(x->>'foreignVersionObservationCount')::bigint+(x->>'foreignExportCount')::bigint>0) THEN requirements:=requirements||'"foreign_references"'::jsonb; END IF;
 IF inventory->>'status'<>'archived' THEN requirements:=requirements||'"document_not_archived"'::jsonb; END IF;
 IF inventory->>'visibility'<>'internal' THEN requirements:=requirements||'"document_shared"'::jsonb; END IF;
 IF p_proposal->'reviewRequirements' IS DISTINCT FROM requirements THEN RAISE EXCEPTION 'Family review requirements mismatch' USING ERRCODE='22023'; END IF;
 IF p_proposal->'knownObjectCount' IS DISTINCT FROM to_jsonb(jsonb_array_length(inventory->'objects')) THEN
  RAISE EXCEPTION 'Invalid family proposal count' USING ERRCODE='22023'; END IF;
 IF p_proposal->>'status'='inspected' THEN
  IF p_proposal->'reason'<>'null'::jsonb OR jsonb_array_length(inventory->'objects')=0
   OR jsonb_array_length(p_proposal->'objects')<>jsonb_array_length(inventory->'objects') THEN RAISE EXCEPTION 'Incomplete family inspection' USING ERRCODE='22023'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_proposal->'objects') LOOP
   IF (item - ARRAY['storageKey','objectVersion','contentSha256','byteSize','artifactIds'])<>'{}'::jsonb
    OR NOT(item ?& ARRAY['storageKey','objectVersion','contentSha256','byteSize','artifactIds'])
    OR jsonb_typeof(item->'contentSha256') IS DISTINCT FROM 'string' OR COALESCE(item->>'contentSha256','') !~ '^[a-f0-9]{64}$'
    OR jsonb_typeof(item->'byteSize') IS DISTINCT FROM 'number'
    OR jsonb_typeof(item->'objectVersion') IS DISTINCT FROM 'string' OR length(item->>'objectVersion') NOT BETWEEN 1 AND 512 OR COALESCE(item->>'objectVersion','') !~ '^[A-Za-z0-9._:-]+$'
    OR (SELECT count(*) FROM jsonb_array_elements(p_proposal->'objects') x WHERE x->'storageKey'=item->'storageKey')<>1 THEN
    RAISE EXCEPTION 'Invalid family descriptor' USING ERRCODE='22023'; END IF;
   SELECT x INTO expected FROM jsonb_array_elements(inventory->'objects') x WHERE x->'storageKey'=item->'storageKey';
   IF expected IS NULL OR expected->'identityConflict'<>'false'::jsonb OR expected->'locatorSupported'<>'true'::jsonb
    OR item->'contentSha256' IS DISTINCT FROM expected->'contentSha256' OR item->'byteSize' IS DISTINCT FROM expected->'byteSize'
    OR item->'artifactIds' IS DISTINCT FROM expected->'artifactIds' THEN RAISE EXCEPTION 'Family descriptor mismatch' USING ERRCODE='22023'; END IF;
  END LOOP;
 ELSIF p_proposal->>'status'='no_objects' THEN
  IF p_proposal->'reason'<>'null'::jsonb OR p_proposal->'objects'<>'[]'::jsonb OR inventory->'objects'<>'[]'::jsonb THEN RAISE EXCEPTION 'Invalid empty family' USING ERRCODE='22023'; END IF;
 ELSIF p_proposal->>'status'='blocked' THEN
  IF COALESCE(p_proposal->>'reason','') NOT IN('identity_conflict','unsupported_locator','object_not_matched') OR p_proposal->'objects'<>'[]'::jsonb THEN RAISE EXCEPTION 'Invalid blocked family' USING ERRCODE='22023'; END IF;
 ELSE RAISE EXCEPTION 'Invalid family status' USING ERRCODE='22023'; END IF;
 SELECT i.worker_actor_id INTO actor FROM public.document_blob_retention_worker_identities i WHERE i.agency_id=p_agency_id AND i.db_role=session_user AND i.status='active';
 INSERT INTO public.document_family_proposal_evidence(agency_id,id,document_id,recorded_actor_id,proposal)
 VALUES(p_agency_id,p_id,p_document_id,actor,p_proposal) ON CONFLICT(agency_id,id) DO NOTHING;
 SELECT * INTO saved FROM public.document_family_proposal_evidence WHERE agency_id=p_agency_id AND id=p_id;
 IF saved.document_id<>p_document_id OR saved.proposal<>p_proposal THEN RAISE EXCEPTION 'Family proposal identity conflict' USING ERRCODE='23505'; END IF;
 RETURN jsonb_build_object('id',saved.id,'documentId',saved.document_id,'recordedActorId',saved.recorded_actor_id,'recordedAt',saved.recorded_at,'proposal',saved.proposal,'inventoryCurrent',true);
END $$;
ALTER FUNCTION public.app_record_document_family_proposal(uuid,uuid,uuid,jsonb) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_record_document_family_proposal(uuid,uuid,uuid,jsonb) FROM PUBLIC,ocs_app,ocs_scanner,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_record_document_family_proposal(uuid,uuid,uuid,jsonb) TO ocs_document_blob_retention_worker;

CREATE FUNCTION public.app_read_document_family_proposal(p_agency_id uuid,p_document_id uuid,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE inventory jsonb; saved public.document_family_proposal_evidence%ROWTYPE;
BEGIN
 inventory:=public.app_read_document_family_retention_inventory(p_agency_id,p_document_id,10000);
 IF inventory IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO saved FROM public.document_family_proposal_evidence WHERE agency_id=p_agency_id AND document_id=p_document_id AND id=p_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('id',saved.id,'documentId',saved.document_id,'recordedActorId',saved.recorded_actor_id,'recordedAt',saved.recorded_at,'proposal',saved.proposal,'inventoryCurrent',saved.proposal->'inventory'=inventory);
END $$;
ALTER FUNCTION public.app_read_document_family_proposal(uuid,uuid,uuid) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_read_document_family_proposal(uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_scanner,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_read_document_family_proposal(uuid,uuid,uuid) TO ocs_document_blob_retention_worker;
COMMENT ON TABLE document_family_proposal_evidence IS 'Private immutable review evidence only. Inherits document metadata/blob lifecycle with RESTRICT disposal dependency; no independent TTL, policy approval, verified physical freshness, deletion authority or deletion receipt. Resource and object versions are worker observations; canonical fingerprints are integrity labels verified by the private JS repository.';
COMMIT;
