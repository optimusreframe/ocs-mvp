CREATE INDEX custom_field_backfills_agency_created_cursor_idx
  ON custom_field_backfills(agency_id, created_at DESC, id DESC);
