BEGIN;

-- Only newly created Task-origin internal proposals use this context. Legacy and
-- generic agency approvals keep NULL provenance; never infer historical sources.
ALTER TABLE approval_requests
  ADD COLUMN source_task_id uuid,
  ADD COLUMN source_task_version integer,
  ADD COLUMN client_id uuid,
  ADD CONSTRAINT approval_task_source_fk FOREIGN KEY(agency_id,source_task_id) REFERENCES tasks(agency_id,id),
  ADD CONSTRAINT approval_task_client_fk FOREIGN KEY(agency_id,client_id) REFERENCES clients(agency_id,id),
  ADD CONSTRAINT approval_task_source_shape CHECK (
    (source_task_id IS NULL AND source_task_version IS NULL AND client_id IS NULL)
    OR (source_task_id IS NOT NULL AND source_task_version IS NOT NULL AND source_task_version > 0
      AND claim_id IS NULL AND action_type='ai_proposal'
      AND preview->>'actionScope' IS NOT DISTINCT FROM 'internalTask'
      AND jsonb_typeof(preview->'automationDeduplicationKey')='string'
      AND preview->>'automationDeduplicationKey' ~ '^[a-f0-9]{64}$')
  );
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_applied_task_state_check;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_applied_task_state_check CHECK (
  applied_task_id IS NULL OR (status='approved' AND action_type='ai_proposal'
    AND (claim_id IS NOT NULL OR source_task_id IS NOT NULL)
    AND preview->>'actionScope'='internalTask')
);
CREATE INDEX approval_requests_source_task_idx ON approval_requests(agency_id,source_task_id) WHERE source_task_id IS NOT NULL;

CREATE FUNCTION app_guard_approval_task_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE source_row record;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.source_task_id IS NOT NULL THEN
      SELECT version,claim_id,client_id INTO source_row FROM public.tasks
      WHERE agency_id=NEW.agency_id AND id=NEW.source_task_id FOR SHARE;
      IF NOT FOUND OR source_row.claim_id IS NOT NULL OR source_row.version IS DISTINCT FROM NEW.source_task_version
        OR source_row.client_id IS DISTINCT FROM NEW.client_id THEN
        RAISE EXCEPTION 'Approval Task provenance does not match its source' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF (OLD.source_task_id,OLD.source_task_version,OLD.client_id) IS DISTINCT FROM
     (NEW.source_task_id,NEW.source_task_version,NEW.client_id) THEN
    RAISE EXCEPTION 'Approval Task provenance is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_guard_approval_task_source() FROM PUBLIC;
CREATE TRIGGER approval_task_source_immutable BEFORE INSERT OR UPDATE ON approval_requests
FOR EACH ROW EXECUTE FUNCTION app_guard_approval_task_source();

COMMIT;
