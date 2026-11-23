BEGIN;
-- NULL means the original agency scope, as already recorded by creation receipts.
-- Preserve the actor/agency/key primary key, immutable grants and tenant RLS.
ALTER TABLE calendar_event_creation_cancellations ALTER COLUMN claim_id DROP NOT NULL;
COMMIT;
