BEGIN;

-- Root deletion is disabled for the application role. Also make historical and
-- access-control lineage resistant to privileged agency-row removal so a future
-- closure workflow cannot silently cascade away its evidence.
ALTER TABLE agency_access_policy_history
  DROP CONSTRAINT agency_access_policy_history_agency_id_fkey,
  ADD CONSTRAINT agency_access_policy_history_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;
ALTER TABLE agency_adjuster_license_history
  DROP CONSTRAINT agency_adjuster_license_history_agency_id_fkey,
  ADD CONSTRAINT agency_adjuster_license_history_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;
ALTER TABLE agency_ai_policy_history
  DROP CONSTRAINT agency_ai_policy_history_agency_id_fkey,
  ADD CONSTRAINT agency_ai_policy_history_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;
ALTER TABLE agency_email_attachment_policy_history
  DROP CONSTRAINT agency_email_attachment_policy_history_agency_id_fkey,
  ADD CONSTRAINT agency_email_attachment_policy_history_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;
ALTER TABLE agency_membership_history
  DROP CONSTRAINT agency_membership_history_agency_id_fkey,
  ADD CONSTRAINT agency_membership_history_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;
ALTER TABLE agency_portal_welcome_template_history
  DROP CONSTRAINT agency_portal_welcome_template_history_agency_id_fkey,
  ADD CONSTRAINT agency_portal_welcome_template_history_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;
ALTER TABLE agency_role_capability_history
  DROP CONSTRAINT agency_role_capability_history_agency_id_fkey,
  ADD CONSTRAINT agency_role_capability_history_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;
ALTER TABLE agency_support_access_policies
  DROP CONSTRAINT agency_support_access_policies_agency_id_fkey,
  ADD CONSTRAINT agency_support_access_policies_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;
ALTER TABLE agency_support_access_policy_history
  DROP CONSTRAINT agency_support_access_policy_history_agency_id_fkey,
  ADD CONSTRAINT agency_support_access_policy_history_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;

COMMIT;
