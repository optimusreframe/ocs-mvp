CREATE INDEX mitigation_partners_agency_name_cursor_idx
  ON mitigation_partners(agency_id, lower(display_name), id);
