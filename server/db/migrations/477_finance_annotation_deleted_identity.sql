BEGIN;
-- Retain the exact deleted identity for new commands; legacy NULL remains unknown.
ALTER TABLE finance_annotation_write_intents DROP CONSTRAINT finance_annotation_write_intents_check1;
ALTER TABLE finance_annotation_write_intents ADD CONSTRAINT finance_annotation_write_intents_command_shape CHECK(
 (state='committed' AND response_status IS NOT NULL AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND
  ((kind='upsert' AND annotation_id IS NOT NULL AND response_status IN (200,201)) OR(kind='delete' AND response_status=200)))
 OR(state='cancelled' AND request_hash IS NULL AND annotation_id IS NULL AND response_status IS NULL)
);
COMMENT ON COLUMN finance_annotation_write_intents.annotation_id IS 'Exact original acted annotation identity; legacy DELETE NULL is unknown, never inferred from a replacement. Cancelled commands have no acted identity.';
COMMIT;
