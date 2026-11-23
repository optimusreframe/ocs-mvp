BEGIN;

ALTER TABLE approval_requests
 ADD COLUMN replaces_approval_id uuid,
 ADD CONSTRAINT approval_replacement_fk FOREIGN KEY(agency_id,replaces_approval_id) REFERENCES approval_requests(agency_id,id),
 ADD CONSTRAINT approval_replacement_shape CHECK(replaces_approval_id IS NULL OR (source_task_id IS NOT NULL AND replaces_approval_id<>id));
CREATE UNIQUE INDEX approval_replacement_one_successor_idx ON approval_requests(agency_id,replaces_approval_id) WHERE replaces_approval_id IS NOT NULL;

CREATE FUNCTION app_guard_approval_replacement() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE prior_row record;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.replaces_approval_id IS DISTINCT FROM NEW.replaces_approval_id THEN
   RAISE EXCEPTION 'Approval replacement provenance is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF NEW.replaces_approval_id IS NULL THEN RETURN NEW; END IF;
 SELECT source_task_id,source_task_version,client_id,status,applied_task_id INTO prior_row
 FROM public.approval_requests WHERE agency_id=NEW.agency_id AND id=NEW.replaces_approval_id FOR SHARE;
 IF NOT FOUND OR prior_row.source_task_id IS NULL
    OR prior_row.source_task_id IS DISTINCT FROM NEW.source_task_id
    OR prior_row.client_id IS DISTINCT FROM NEW.client_id
    OR prior_row.source_task_version>=NEW.source_task_version
    OR prior_row.status NOT IN ('cancelled','approved','rejected') OR prior_row.applied_task_id IS NOT NULL
    OR NEW.status<>'draft' OR NEW.version<>1 OR NEW.decided_by IS NOT NULL
    OR NEW.decided_at IS NOT NULL OR NEW.decision_note<>'' OR NEW.applied_task_id IS NOT NULL THEN
  RAISE EXCEPTION 'Approval replacement must be a new draft from a newer version of the same unapplied closed source' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_guard_approval_replacement() FROM PUBLIC;
CREATE TRIGGER approval_replacement_immutable BEFORE INSERT OR UPDATE ON approval_requests
FOR EACH ROW EXECUTE FUNCTION app_guard_approval_replacement();

COMMIT;
