BEGIN;
-- Prospective only: no inference or backfill for legacy/manual/delayed Claim rows.
ALTER TABLE approval_requests DROP CONSTRAINT approval_task_source_shape;
ALTER TABLE approval_requests ADD CONSTRAINT approval_task_source_shape CHECK (
  (source_task_id IS NULL AND source_task_version IS NULL AND client_id IS NULL)
  OR (source_task_id IS NOT NULL AND source_task_version IS NOT NULL AND source_task_version>0
    AND jsonb_typeof(preview->'automationDeduplicationKey') IS NOT DISTINCT FROM 'string'
    AND preview->>'automationDeduplicationKey' ~ '^[a-f0-9]{64}$'
    AND ((claim_id IS NULL AND action_type='ai_proposal' AND preview->>'actionScope' IS NOT DISTINCT FROM 'internalTask')
      OR (claim_id IS NOT NULL AND client_id IS NULL AND action_type IN
        ('ai_proposal','email_draft','sms_draft','call_note','document_generation','portal_update','payment_proposal','signature_packet','workflow_change'))))
);

CREATE OR REPLACE FUNCTION app_guard_approval_task_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE source_row record;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.source_task_id IS NOT NULL THEN
      SELECT version,claim_id,client_id INTO source_row FROM public.tasks
      WHERE agency_id=NEW.agency_id AND id=NEW.source_task_id FOR SHARE;
      IF NOT FOUND OR source_row.claim_id IS DISTINCT FROM NEW.claim_id OR source_row.version IS DISTINCT FROM NEW.source_task_version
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
  IF OLD.source_task_id IS NOT NULL AND OLD.claim_id IS DISTINCT FROM NEW.claim_id THEN
    RAISE EXCEPTION 'Approval Task parent is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_guard_approval_replacement() RETURNS trigger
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
 SELECT source_task_id,source_task_version,client_id,claim_id,status,applied_task_id INTO prior_row
 FROM public.approval_requests WHERE agency_id=NEW.agency_id AND id=NEW.replaces_approval_id FOR SHARE;
 IF NOT FOUND OR prior_row.source_task_id IS NULL
    OR prior_row.source_task_id IS DISTINCT FROM NEW.source_task_id
    OR prior_row.claim_id IS DISTINCT FROM NEW.claim_id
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

COMMIT;
