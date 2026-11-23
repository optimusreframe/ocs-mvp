BEGIN;

-- Native document requests retain their type and human review. They share the
-- existing explicit private artifact application; unbound requests cannot link.
ALTER TABLE approval_requests
  DROP CONSTRAINT approval_requests_applied_document_state_check;

ALTER TABLE approval_requests
  ADD CONSTRAINT approval_requests_applied_document_state_check
  CHECK (
    applied_document_id IS NULL OR COALESCE((
      status = 'approved'
      AND claim_id IS NOT NULL
      AND (
        (action_type = 'ai_proposal' AND preview->>'actionScope' = 'documentGeneration')
        OR (
          action_type = 'document_generation'
          AND jsonb_typeof(preview->'documentTemplateDraftId') = 'string'
          AND preview->>'documentTemplateDraftId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          AND jsonb_typeof(preview->'documentTemplateVersion') = 'number'
          AND preview->>'documentTemplateVersion' ~ '^[1-9][0-9]{0,9}$'
        )
      )
    ), false)
  );

COMMENT ON COLUMN approval_requests.applied_document_id IS
  'Private claim document linked only by explicit application of an approved native or AI document proposal; native requests require a versioned template reference.';

COMMIT;
