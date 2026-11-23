-- All rows below are fabricated local fixtures. Do not replace with customer data.
INSERT INTO agencies (id, display_name, status) VALUES
  ('11111111-1111-4111-8111-111111111111', 'OCS Synthetic Agency A · DEMO', 'active'),
  ('11111111-1111-4111-8111-222222222222', 'OCS Synthetic Agency B · DEMO', 'active')
ON CONFLICT DO NOTHING;

-- Read-only synthetic accounting mirror fixture. Source values are fabricated and versioned.
INSERT INTO finance_source_rows(id,agency_id,source_snapshot_id,source_sheet,source_reference,source_version,source_date,customer_label,claim_reference,entry_type,description,amount_cents,currency,source_match) VALUES
  ('95111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','sheets-demo-2026-10-19','Transactions','Transactions!284','v1','2026-10-19','Synthetic Customer A · DEMO','OCS-DEMO-01482','carrier-payment','Synthetic carrier payment entry',845000,'USD','matched'),
  ('95111111-1111-4111-8111-111111111112','11111111-1111-4111-8111-111111111111','sheets-demo-2026-10-19','Entradas','Entradas!190','v1','2026-10-18','Synthetic Customer B · DEMO','OCS-DEMO-01477','agency-receipt','Synthetic agency fee receipt',120000,'USD','matched'),
  ('95111111-1111-4111-8111-111111111113','11111111-1111-4111-8111-111111111111','sheets-demo-2026-10-19','Transactions','Transactions!291','v1','2026-10-18','Unmatched synthetic entry · DEMO',NULL,'check-received','Synthetic check notice · verify before association',535000,'USD','review'),
  ('95111111-1111-4111-8111-111111111114','11111111-1111-4111-8111-111111111111','sheets-demo-2026-10-19','Gastos','Gastos!042','v1','2026-10-17','OCS Synthetic Agency · DEMO',NULL,'expense','Synthetic field inspection expense',18500,'USD','review'),
  ('95111111-1111-4111-8111-111111111115','11111111-1111-4111-8111-111111111111','sheets-demo-2026-10-19','Leads','Leads!018','v1','2026-10-16','Prospective synthetic customer · DEMO',NULL,'lead','Synthetic intake referral',0,'USD','review')
ON CONFLICT (agency_id,source_snapshot_id,source_reference) DO NOTHING;

INSERT INTO auth_principals (id,status) VALUES
  ('81111111-1111-4111-8111-111111111111','active'),
  ('81111111-1111-4111-8111-111111111114','active'),
  ('81111111-1111-4111-8111-aaaaaaaaaaaa','active'),
  ('81111111-1111-4111-8111-111111111112','active'),
  ('81111111-1111-4111-8111-111111111113','active'),
  ('81111111-1111-4111-8111-222222222222','active'),
  ('82111111-1111-4111-8111-111111111111','active'),
  ('83111111-1111-4111-8111-111111111111','active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO clients (id, agency_id, display_name, email, phone, status, created_by) VALUES
  ('21111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'Synthetic Client A · DEMO', 'client-a@example.invalid', '+1 (555) 555-0136', 'active','81111111-1111-4111-8111-111111111111'),
  ('21111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', 'Synthetic Client B · DEMO', 'client-b@example.invalid', NULL, 'active','81111111-1111-4111-8111-222222222222')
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

INSERT INTO memberships (id, agency_id, user_id, role, status, display_label) VALUES
  ('71111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-111111111111', 'agency_admin', 'active', 'Alex Parker · DEMO'),
  ('71111111-1111-4111-8111-111111111114', '11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-111111111114', 'agency_admin', 'active', 'Sam Taylor · DEMO'),
  ('71111111-1111-4111-8111-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-aaaaaaaaaaaa', 'adjuster', 'active', 'Jordan Rivera · DEMO'),
  ('71111111-1111-4111-8111-111111111112', '11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-111111111112', 'assistant', 'active', 'Casey Brooks · DEMO'),
  ('71111111-1111-4111-8111-111111111113', '11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-111111111113', 'accounting', 'active', 'Morgan Lee · DEMO'),
  ('71111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', '81111111-1111-4111-8111-222222222222', 'adjuster', 'active', 'Riley Quinn · DEMO')
ON CONFLICT (agency_id,id) DO NOTHING;

INSERT INTO agency_access_policies (agency_id, role, client_scope, updated_by) VALUES
  ('11111111-1111-4111-8111-111111111111','adjuster','assigned_or_created','81111111-1111-4111-8111-111111111111'),
  ('11111111-1111-4111-8111-111111111111','assistant','assigned_or_created','81111111-1111-4111-8111-111111111111'),
  ('11111111-1111-4111-8111-222222222222','adjuster','assigned_or_created','81111111-1111-4111-8111-222222222222'),
  ('11111111-1111-4111-8111-222222222222','assistant','assigned_or_created','81111111-1111-4111-8111-222222222222')
ON CONFLICT (agency_id, role) DO NOTHING;

INSERT INTO agency_role_capabilities(agency_id,role,capabilities,updated_by) VALUES
  ('11111111-1111-4111-8111-111111111111','adjuster',ARRAY['clients.read','clients.write','claims.read','claims.write','claims.assign','tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write','documents.read','documents.write','documents.extract','support.tickets.read','support.tickets.write','support.tickets.assign','approvals.read','approvals.write','activity.read'],'81111111-1111-4111-8111-111111111111'),
  ('11111111-1111-4111-8111-111111111111','assistant',ARRAY['clients.read','clients.write','claims.read','claims.write','tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write','documents.read','documents.write','support.tickets.read','support.tickets.write','approvals.read','approvals.write','activity.read'],'81111111-1111-4111-8111-111111111111'),
  ('11111111-1111-4111-8111-111111111111','accounting',ARRAY['clients.read','finance.read','finance.reconcile'],'81111111-1111-4111-8111-111111111111'),
  ('11111111-1111-4111-8111-222222222222','adjuster',ARRAY['clients.read','clients.write','claims.read','claims.write','claims.assign','tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write','documents.read','documents.write','documents.extract','support.tickets.read','support.tickets.write','support.tickets.assign','approvals.read','approvals.write','activity.read'],'81111111-1111-4111-8111-222222222222'),
  ('11111111-1111-4111-8111-222222222222','assistant',ARRAY['clients.read','clients.write','claims.read','claims.write','tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write','documents.read','documents.write','support.tickets.read','support.tickets.write','approvals.read','approvals.write','activity.read'],'81111111-1111-4111-8111-222222222222'),
  ('11111111-1111-4111-8111-222222222222','accounting',ARRAY['clients.read','finance.read','finance.reconcile'],'81111111-1111-4111-8111-222222222222')
ON CONFLICT (agency_id,role) DO NOTHING;

INSERT INTO property_mortgages (id, agency_id, property_id, lender_name, loan_status, escrow_status, last_verified_on, created_by) VALUES
  ('a2111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '31111111-1111-4111-8111-111111111111', 'Synthetic Mortgage Servicer · DEMO', 'active', 'escrowed', '2026-10-01', '81111111-1111-4111-8111-111111111111')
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

INSERT INTO claims (id, agency_id, client_id, property_id, policy_id, loss_type, loss_date, region, stage, status, workflow_id, workflow_version, assignee_membership_id, created_by, claim_number) VALUES
  ('61111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111111', '31111111-1111-4111-8111-111111111111', '41111111-1111-4111-8111-111111111111', 'water', '2026-09-20', 'FL', 'intake', 'open', '51111111-1111-4111-8111-111111111111', 1, '71111111-1111-4111-8111-aaaaaaaaaaaa', '81111111-1111-4111-8111-aaaaaaaaaaaa', 'OCS-26-01482'),
  ('61111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-222222222222', '21111111-1111-4111-8111-222222222222', '31111111-1111-4111-8111-222222222222', '41111111-1111-4111-8111-222222222222', 'wind', '2026-09-21', 'GA', 'intake', 'open', '51111111-1111-4111-8111-222222222222', 1, '71111111-1111-4111-8111-222222222222', '81111111-1111-4111-8111-222222222222', NULL)
ON CONFLICT DO NOTHING;

INSERT INTO claim_policyholders (agency_id, claim_id, policyholder_id) VALUES
  ('11111111-1111-4111-8111-111111111111', '61111111-1111-4111-8111-111111111111', '22111111-1111-4111-8111-111111111111'),
  ('11111111-1111-4111-8111-222222222222', '61111111-1111-4111-8111-222222222222', '22111111-1111-4111-8111-222222222222')
ON CONFLICT DO NOTHING;

INSERT INTO phone_claim_matches (agency_id, source_activity_id, claim_id, version, updated_by) VALUES
  ('11111111-1111-4111-8111-111111111111', 'phone-demo-call-maria', '61111111-1111-4111-8111-111111111111', 1, '81111111-1111-4111-8111-aaaaaaaaaaaa'),
  ('11111111-1111-4111-8111-111111111111', 'phone-demo-sms-maria', '61111111-1111-4111-8111-111111111111', 1, '81111111-1111-4111-8111-aaaaaaaaaaaa')
ON CONFLICT DO NOTHING;

INSERT INTO mitigation_partners (id,agency_id,display_name,status) VALUES
  ('a3111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','Harbor Mitigation · DEMO','active'),
  ('a4111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','Sunrise Restoration · DEMO','active')
ON CONFLICT DO NOTHING;

INSERT INTO policyholder_portal_identities (agency_id,policyholder_id,identity_id,status) VALUES
  ('11111111-1111-4111-8111-111111111111','22111111-1111-4111-8111-111111111111','82111111-1111-4111-8111-111111111111','active')
ON CONFLICT DO NOTHING;

INSERT INTO mitigation_partner_identities (agency_id,partner_id,identity_id,status) VALUES
  ('11111111-1111-4111-8111-111111111111','a3111111-1111-4111-8111-111111111111','83111111-1111-4111-8111-111111111111','active')
ON CONFLICT DO NOTHING;

INSERT INTO claim_mitigation_partners (agency_id,claim_id,partner_id,shared_sections,status,created_by) VALUES
  ('11111111-1111-4111-8111-111111111111','61111111-1111-4111-8111-111111111111','a3111111-1111-4111-8111-111111111111',ARRAY['work_order']::text[],'active','81111111-1111-4111-8111-111111111111')
ON CONFLICT DO NOTHING;

INSERT INTO documents (id, agency_id, claim_id, file_name, media_type, byte_size, classification, scan_status, status, visibility, created_by) VALUES
  ('a1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', '61111111-1111-4111-8111-111111111111', 'synthetic-estimate.pdf', 'application/pdf', NULL, 'customer_shareable', 'not_uploaded', 'metadata_only', 'internal', '81111111-1111-4111-8111-aaaaaaaaaaaa')
ON CONFLICT DO NOTHING;
