-- All rows below are fabricated local fixtures. Do not replace with customer data.
INSERT INTO agencies (id, display_name, status) VALUES
  ('11111111-1111-4111-8111-111111111111', 'OCS Synthetic Agency A · DEMO', 'active'),
  ('11111111-1111-4111-8111-222222222222', 'OCS Synthetic Agency B · DEMO', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO clients (id, agency_id, display_name, email, phone, status) VALUES
  ('21111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'Synthetic Client A · DEMO', 'client-a@example.invalid', NULL, 'active'),
  ('21111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', 'Synthetic Client B · DEMO', 'client-b@example.invalid', NULL, 'active')
ON CONFLICT DO NOTHING;

INSERT INTO policyholders (id, agency_id, client_id, display_name, status) VALUES
  ('22111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111111', 'Synthetic Policyholder A · DEMO', 'active'),
  ('22111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', '21111111-1111-4111-8111-222222222222', 'Synthetic Policyholder B · DEMO', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO properties (id, agency_id, client_id, address_line1, city, region, postal_code, status) VALUES
  ('31111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111111', '100 Demo Way', 'Orlando', 'FL', '32801', 'active'),
  ('31111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', '21111111-1111-4111-8111-222222222222', '200 Sample Street', 'Atlanta', 'GA', '30301', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO policies (id, agency_id, client_id, property_id, carrier_name, policy_number, effective_date, expiration_date, status) VALUES
  ('41111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111111', '31111111-1111-4111-8111-111111111111', 'Synthetic Carrier A', 'DEMO-POLICY-A', '2026-01-01', '2027-01-01', 'active'),
  ('41111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', '21111111-1111-4111-8111-222222222222', '31111111-1111-4111-8111-222222222222', 'Synthetic Carrier B', 'DEMO-POLICY-B', '2026-01-01', '2027-01-01', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO memberships (id, agency_id, user_id, role, status) VALUES
  ('71111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-111111111111', 'agency_admin', 'active'),
  ('71111111-1111-4111-8111-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-aaaaaaaaaaaa', 'adjuster', 'active'),
  ('71111111-1111-4111-8111-111111111112', '11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-111111111112', 'assistant', 'active'),
  ('71111111-1111-4111-8111-111111111113', '11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-111111111113', 'accounting', 'active'),
  ('71111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', '81111111-1111-4111-8111-222222222222', 'adjuster', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO adjuster_licenses (id, agency_id, membership_id, region, valid_from, expires_at, status) VALUES
  ('91111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '71111111-1111-4111-8111-aaaaaaaaaaaa', 'FL', '2026-01-01', '2030-01-01', 'active'),
  ('91111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', '71111111-1111-4111-8111-222222222222', 'GA', '2026-01-01', '2030-01-01', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO claim_workflows (id, agency_id, version, status, initial_stage, stages, transitions) VALUES
  ('51111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 1, 'published', 'intake',
    '[{"key":"intake"},{"key":"review"},{"key":"closed"}]'::jsonb,
    '[{"key":"submit-review","from":"intake","to":"review","requiredDocumentTypes":["estimate"]},{"key":"close","from":"review","to":"closed"}]'::jsonb),
  ('51111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', 1, 'published', 'intake',
    '[{"key":"intake"},{"key":"review"},{"key":"closed"}]'::jsonb,
    '[{"key":"submit-review","from":"intake","to":"review","requiredDocumentTypes":["estimate"]},{"key":"close","from":"review","to":"closed"}]'::jsonb)
ON CONFLICT DO NOTHING;

INSERT INTO claims (id, agency_id, client_id, property_id, policy_id, loss_type, loss_date, region, stage, status, workflow_id, workflow_version, assignee_membership_id, created_by) VALUES
  ('61111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111111', '31111111-1111-4111-8111-111111111111', '41111111-1111-4111-8111-111111111111', 'water', '2026-09-20', 'FL', 'intake', 'open', '51111111-1111-4111-8111-111111111111', 1, '71111111-1111-4111-8111-aaaaaaaaaaaa', '81111111-1111-4111-8111-aaaaaaaaaaaa'),
  ('61111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', '21111111-1111-4111-8111-222222222222', '31111111-1111-4111-8111-222222222222', '41111111-1111-4111-8111-222222222222', 'wind', '2026-09-21', 'GA', 'intake', 'open', '51111111-1111-4111-8111-222222222222', 1, '71111111-1111-4111-8111-222222222222', '81111111-1111-4111-8111-222222222222')
ON CONFLICT DO NOTHING;

INSERT INTO claim_policyholders (agency_id, claim_id, policyholder_id) VALUES
  ('11111111-1111-4111-8111-111111111111', '61111111-1111-4111-8111-111111111111', '22111111-1111-4111-8111-111111111111'),
  ('11111111-1111-4111-8111-222222222222', '61111111-1111-4111-8111-222222222222', '22111111-1111-4111-8111-222222222222')
ON CONFLICT DO NOTHING;

INSERT INTO documents (id, agency_id, claim_id, file_name, media_type, byte_size, classification, scan_status, status, visibility, created_by) VALUES
  ('a1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '61111111-1111-4111-8111-111111111111', 'synthetic-estimate.pdf', 'application/pdf', NULL, 'customer_shareable', 'not_uploaded', 'metadata_only', 'internal', '81111111-1111-4111-8111-aaaaaaaaaaaa')
ON CONFLICT DO NOTHING;
