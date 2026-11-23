BEGIN;

-- Stores the verified OIDC issuer/subject pair for a local principal.
-- This is a mapping only: it contains no tokens, claims payloads, or PII.
-- A trusted authentication adapter must validate the issuer and signature
-- before using claims to look up this mapping.
CREATE TABLE auth_identity_bindings (
  issuer text COLLATE "C" NOT NULL CHECK (length(issuer) BETWEEN 1 AND 512 AND issuer ~ '^https://[^[:space:]]+$'),
  subject text COLLATE "C" NOT NULL CHECK (length(subject) BETWEEN 1 AND 255 AND subject !~ '[[:cntrl:]]'),
  principal_id uuid NOT NULL REFERENCES auth_principals(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
  verified_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, subject)
);

CREATE INDEX auth_identity_bindings_principal_idx
  ON auth_identity_bindings(principal_id,status);

-- No application-role grants are made here. Authentication/session work must
-- explicitly define the trusted resolver role and its threat model first.
COMMENT ON TABLE auth_identity_bindings IS
  'Provider-neutral OIDC issuer/subject mapping to an OCS principal; mapping rows are operator/auth-service managed, contain no credentials, and are not readable by ocs_app.';

COMMIT;
