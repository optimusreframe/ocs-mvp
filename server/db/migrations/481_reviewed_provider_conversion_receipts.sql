BEGIN;

-- Existing links attest to the conversion, but cannot attest to its original nonce or membership.
ALTER TABLE public.provider_import_review_conversions
  ADD COLUMN reviewed_membership_id uuid,
  ADD COLUMN reviewed_key_hash bytea,
  ADD COLUMN reviewed_checkpoint_version integer,
  ADD COLUMN reviewed_snapshot_generation integer,
  ADD COLUMN reviewed_mapping_version integer,
  ADD COLUMN reviewed_item_count integer,
  ADD COLUMN reviewed_has_mortgage boolean,
  ADD CONSTRAINT provider_reviewed_receipt_complete CHECK (
    num_nonnulls(reviewed_membership_id,reviewed_key_hash,reviewed_checkpoint_version,reviewed_snapshot_generation,
      reviewed_mapping_version,reviewed_item_count,reviewed_has_mortgage) IN (0,7)
    AND octet_length(reviewed_key_hash)=32 AND reviewed_checkpoint_version>0 AND reviewed_snapshot_generation>0
    AND reviewed_mapping_version>0 AND reviewed_item_count BETWEEN 1 AND 100
  );
CREATE UNIQUE INDEX provider_reviewed_conversion_key ON public.provider_import_review_conversions
  (agency_id,created_by,reviewed_membership_id,reviewed_key_hash) WHERE reviewed_key_hash IS NOT NULL;

-- The API role can serialize a reviewed decision with worker updates without acquiring any
-- permission to modify worker state. The source and tenant are fixed by this function.
CREATE FUNCTION public.app_lock_claimwizard_conversion_generation()
RETURNS TABLE(status text, checkpoint_version integer, snapshot_generation integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT s.status,s.checkpoint_version,s.snapshot_generation FROM public.provider_import_source_status s
  WHERE s.agency_id=public.app_current_agency() AND s.source='ClaimWizard' FOR SHARE OF s
$$;
REVOKE ALL ON FUNCTION public.app_lock_claimwizard_conversion_generation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lock_claimwizard_conversion_generation() TO ocs_app;
COMMIT;
