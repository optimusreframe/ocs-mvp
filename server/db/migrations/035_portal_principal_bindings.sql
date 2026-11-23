BEGIN;

-- Provider-neutral bindings from identities resolved by a trusted auth adapter
-- to the tenant party they represent. These rows contain no credentials.
CREATE TABLE policyholder_portal_identities (
  agency_id uuid NOT NULL,
  policyholder_id uuid NOT NULL,
  identity_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, policyholder_id, identity_id),
  FOREIGN KEY (agency_id, policyholder_id) REFERENCES policyholders(agency_id,id)
);

CREATE INDEX policyholder_portal_identities_lookup_idx
  ON policyholder_portal_identities(agency_id,identity_id,status,policyholder_id);

CREATE TABLE mitigation_partner_identities (
  agency_id uuid NOT NULL,
  partner_id uuid NOT NULL,
  identity_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, partner_id, identity_id),
  FOREIGN KEY (agency_id, partner_id) REFERENCES mitigation_partners(agency_id,id)
);

CREATE INDEX mitigation_partner_identities_lookup_idx
  ON mitigation_partner_identities(agency_id,identity_id,status,partner_id);

ALTER TABLE policyholder_portal_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE policyholder_portal_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policyholder_portal_identities
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());

ALTER TABLE mitigation_partner_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE mitigation_partner_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mitigation_partner_identities
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());

GRANT SELECT ON policyholder_portal_identities,mitigation_partner_identities TO ocs_app;

COMMIT;
