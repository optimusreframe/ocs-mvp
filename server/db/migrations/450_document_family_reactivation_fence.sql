BEGIN;
-- Preserve archived lineage when an effect may already have dispatched. A receipt
-- or missing receipt is not a proof that the bytes can safely be served again.
CREATE FUNCTION public.guard_document_family_reactivation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF (NEW.status IS DISTINCT FROM 'archived' OR NEW.visibility IS DISTINCT FROM 'internal')
  AND current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
  RAISE EXCEPTION 'Fresh reactivation snapshot required'
   USING ERRCODE='55000',CONSTRAINT='document_family_reactivation_fence';
 END IF;
 IF (NEW.status IS DISTINCT FROM 'archived' OR NEW.visibility IS DISTINCT FROM 'internal')
  AND EXISTS (
   SELECT 1 FROM public.document_family_effect_reservations r
   JOIN public.document_family_object_removal_intents i
    ON i.agency_id=r.agency_id AND i.reservation_id=r.id
   JOIN public.document_family_object_removal_events e
    ON e.agency_id=i.agency_id AND e.intent_id=i.id AND e.kind='attempt_started'
   WHERE r.agency_id=NEW.agency_id AND r.document_id=NEW.id
  ) THEN
  RAISE EXCEPTION 'Document family cannot be reactivated after a retention attempt'
   USING ERRCODE='55000',CONSTRAINT='document_family_reactivation_fence';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_document_family_reactivation() FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker;
CREATE TRIGGER document_family_reactivation_fence BEFORE UPDATE OF status,visibility ON public.documents
 FOR EACH ROW EXECUTE FUNCTION public.guard_document_family_reactivation();
COMMENT ON FUNCTION public.guard_document_family_reactivation() IS 'Private native reactivation fence after any committed family attempt; retains archived/internal metadata through ambiguity, receipts and revocation. No storage IO, retry or erasure authority. Fresh trigger queries serialize with source document locks; never acquire worker advisory locks in this trigger.';
COMMIT;
