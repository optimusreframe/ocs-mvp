-- Explicit agency-local identity and immutable Carrier name snapshot. Legacy policies stay unlinked.
ALTER TABLE carrier_versions ADD CONSTRAINT carrier_versions_binding_snapshot_key
  UNIQUE (agency_id, carrier_id, version, display_name);
ALTER TABLE policies ADD COLUMN carrier_id uuid, ADD COLUMN carrier_version integer;
ALTER TABLE policies ADD CONSTRAINT policies_carrier_pair_check
  CHECK ((carrier_id IS NULL) = (carrier_version IS NULL));
ALTER TABLE policies ADD CONSTRAINT policies_carrier_snapshot_fk
  FOREIGN KEY (agency_id, carrier_id, carrier_version, carrier_name)
  REFERENCES carrier_versions(agency_id, carrier_id, version, display_name);
CREATE INDEX policies_carrier_binding_idx ON policies(agency_id,carrier_id) WHERE carrier_id IS NOT NULL;
