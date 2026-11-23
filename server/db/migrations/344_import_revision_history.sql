BEGIN;

-- Keep every reviewed import revision as append-only lineage. The previous
-- one-row-per-source-record key prevented a safely reversed record from ever
-- being reviewed again, while a revision unique index still prevents replays.
ALTER TABLE public.import_source_records
  DROP CONSTRAINT import_source_records_pkey;

ALTER TABLE public.import_source_records
  ADD CONSTRAINT import_source_records_pkey
    PRIMARY KEY (agency_id,source,source_record_id,batch_id);

CREATE UNIQUE INDEX import_source_records_revision_unique
  ON public.import_source_records(agency_id,source,source_record_id,COALESCE(source_version,''));

COMMIT;
