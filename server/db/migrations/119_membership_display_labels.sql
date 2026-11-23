BEGIN;

ALTER TABLE memberships
  ADD COLUMN display_label text
  CHECK (display_label IS NULL OR (
    length(display_label) BETWEEN 1 AND 120
    AND btrim(display_label)=display_label
    AND display_label !~ '[[:cntrl:]]'
  ));

COMMENT ON COLUMN memberships.display_label IS
  'Optional tenant-managed human-readable label for agency workspace references. No provider identity details are copied.';

CREATE OR REPLACE FUNCTION ocs_audit_access_policy_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type NOT IN ('agency.access-policy.updated','agency.membership.updated','agency.role_capabilities.updated') THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);

  CASE p_event_type
    WHEN 'agency.access-policy.updated' THEN RETURN actual_keys=ARRAY['changedScopes','role']::text[];
    WHEN 'agency.membership.updated' THEN
      IF actual_keys=ARRAY['fromRole','fromStatus','toRole','toStatus']::text[] THEN RETURN true; END IF;
      RETURN actual_keys=ARRAY['displayLabelChanged','fromRole','fromStatus','toRole','toStatus']::text[]
        AND jsonb_typeof(p_changes->'displayLabelChanged')='boolean'
        AND p_changes->'displayLabelChanged'='true'::jsonb;
    WHEN 'agency.role_capabilities.updated' THEN RETURN actual_keys=ARRAY['addedCapabilities','removedCapabilities','role']::text[];
    ELSE RETURN false;
  END CASE;
END
$$;

COMMIT;
