BEGIN;

-- Global, provider-neutral principal identifiers. No names, contact details,
-- credentials, access tokens, or provider subjects are stored here.
CREATE TABLE auth_principals (
  id uuid PRIMARY KEY,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Preserve principals already present in a long-lived local database before
-- adding references. Fresh databases receive synthetic principals from seed.sql.
INSERT INTO auth_principals(id,status)
SELECT user_id,'active' FROM memberships
UNION
SELECT identity_id,'active' FROM policyholder_portal_identities
UNION
SELECT identity_id,'active' FROM mitigation_partner_identities
ON CONFLICT (id) DO NOTHING;

ALTER TABLE memberships
  ADD CONSTRAINT memberships_auth_principal_fk
  FOREIGN KEY (user_id) REFERENCES auth_principals(id);

ALTER TABLE policyholder_portal_identities
  ADD CONSTRAINT policyholder_portal_identity_principal_fk
  FOREIGN KEY (identity_id) REFERENCES auth_principals(id);

ALTER TABLE mitigation_partner_identities
  ADD CONSTRAINT mitigation_partner_identity_principal_fk
  FOREIGN KEY (identity_id) REFERENCES auth_principals(id);

-- The app role can ask whether a known principal is active without selecting
-- from the global principal registry or enumerating identities across tenants.
CREATE FUNCTION app_auth_principal_is_active(principal_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
STRICT
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.auth_principals principal
    WHERE principal.id = principal_id AND principal.status = 'active'
  )
$$;

REVOKE ALL ON FUNCTION app_auth_principal_is_active(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_auth_principal_is_active(uuid) TO ocs_app;

COMMIT;
