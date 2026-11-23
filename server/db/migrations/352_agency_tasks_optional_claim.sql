BEGIN;

-- Administrative agency tasks need no synthetic claim. Existing composite
-- foreign keys and tenant RLS remain in force for claim-linked tasks.
ALTER TABLE public.tasks ALTER COLUMN claim_id DROP NOT NULL;

COMMIT;
