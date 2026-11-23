BEGIN;

CREATE INDEX import_sync_page_reviews_history_idx
  ON public.import_sync_page_reviews(agency_id,source,created_at DESC,page_key DESC);

COMMIT;
