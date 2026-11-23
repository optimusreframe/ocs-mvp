BEGIN;

ALTER TABLE clients
  ADD COLUMN custom_values jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(custom_values)='object' AND octet_length(custom_values::text)<=32768);

ALTER TABLE claims
  ADD COLUMN custom_values jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(custom_values)='object' AND octet_length(custom_values::text)<=32768);

COMMENT ON COLUMN clients.custom_values IS
  'Allowlisted values for active tenant custom-field definitions; omitted from general client projections and logs.';
COMMENT ON COLUMN claims.custom_values IS
  'Allowlisted values for active tenant custom-field definitions; omitted from general claim projections and logs.';

COMMIT;
