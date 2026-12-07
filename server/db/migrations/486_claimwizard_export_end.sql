BEGIN;
ALTER TABLE public.provider_import_review_proposals ADD COLUMN export_end jsonb,
  ADD CONSTRAINT provider_export_end_scope CHECK (export_end IS NULL OR (
    source='ClaimWizard' AND jsonb_typeof(export_end)='object' AND octet_length(export_end::text)<=32768
    AND export_end @> jsonb_build_object('kind','synthetic-claimwizard-full-export-end-v1',
      'agencyId',agency_id,'generation',snapshot_generation,'endCheckpoint',checkpoint_version)
  ));
CREATE UNIQUE INDEX provider_export_end_generation ON public.provider_import_review_proposals
  (agency_id,snapshot_generation) WHERE export_end IS NOT NULL;
COMMIT;
