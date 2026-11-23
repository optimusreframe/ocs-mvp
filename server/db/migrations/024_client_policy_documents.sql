BEGIN;

ALTER TABLE policies
  ADD CONSTRAINT policies_agency_id_client_property_unique
    UNIQUE (agency_id, id, client_id, property_id);

ALTER TABLE claims
  ADD CONSTRAINT claims_agency_id_client_property_unique
    UNIQUE (agency_id, id, client_id, property_id);

ALTER TABLE documents
  ALTER COLUMN claim_id DROP NOT NULL,
  ADD COLUMN client_id uuid,
  ADD COLUMN property_id uuid,
  ADD COLUMN policy_id uuid,
  ADD CONSTRAINT documents_claim_or_client_subject
    CHECK (claim_id IS NOT NULL OR client_id IS NOT NULL),
  ADD CONSTRAINT documents_policy_requires_client_property
    CHECK (policy_id IS NULL OR (client_id IS NOT NULL AND property_id IS NOT NULL)),
  ADD CONSTRAINT documents_agency_client_fk
    FOREIGN KEY (agency_id, client_id) REFERENCES clients(agency_id, id),
  ADD CONSTRAINT documents_agency_property_client_fk
    FOREIGN KEY (agency_id, property_id, client_id) REFERENCES properties(agency_id, id, client_id),
  ADD CONSTRAINT documents_agency_policy_fk
    FOREIGN KEY (agency_id, policy_id) REFERENCES policies(agency_id, id),
  ADD CONSTRAINT documents_agency_policy_client_property_fk
    FOREIGN KEY (agency_id, policy_id, client_id, property_id)
      REFERENCES policies(agency_id, id, client_id, property_id),
  ADD CONSTRAINT documents_agency_claim_client_property_fk
    FOREIGN KEY (agency_id, claim_id, client_id, property_id)
      REFERENCES claims(agency_id, id, client_id, property_id);

CREATE INDEX documents_agency_client_created_id_idx
  ON documents (agency_id, client_id, created_at DESC, id DESC)
  WHERE client_id IS NOT NULL;

CREATE INDEX documents_agency_policy_created_id_idx
  ON documents (agency_id, policy_id, created_at DESC, id DESC)
  WHERE policy_id IS NOT NULL;

COMMENT ON COLUMN documents.client_id IS 'Optional direct client subject for policy intake before a claim exists.';
COMMENT ON COLUMN documents.policy_id IS 'Optional policy association; composite FK enforces same agency/client/property.';

COMMIT;
