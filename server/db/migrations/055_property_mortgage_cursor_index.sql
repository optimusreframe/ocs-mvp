CREATE INDEX property_mortgages_property_created_cursor_idx
  ON property_mortgages(property_id, created_at, id);
