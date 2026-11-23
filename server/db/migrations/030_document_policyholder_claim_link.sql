ALTER TABLE documents
  ADD CONSTRAINT documents_policyholder_claim_membership_fk
  FOREIGN KEY (agency_id, claim_id, policyholder_id)
  REFERENCES claim_policyholders (agency_id, claim_id, policyholder_id);

COMMENT ON CONSTRAINT documents_policyholder_claim_membership_fk ON documents IS
  'A document may name a policyholder only when that policyholder is explicitly linked to the same claim and agency.';
