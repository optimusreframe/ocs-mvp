BEGIN;
ALTER TABLE public.tasks ADD COLUMN client_id uuid;
ALTER TABLE public.tasks ADD CONSTRAINT tasks_direct_client_fk FOREIGN KEY (agency_id,client_id) REFERENCES public.clients(agency_id,id);
ALTER TABLE public.tasks ADD CONSTRAINT tasks_exclusive_parent CHECK (claim_id IS NULL OR client_id IS NULL);
CREATE INDEX tasks_direct_client_updated_idx ON public.tasks(agency_id,client_id,updated_at DESC,id DESC) WHERE client_id IS NOT NULL;
COMMIT;
