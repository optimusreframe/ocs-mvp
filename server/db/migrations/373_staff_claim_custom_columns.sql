BEGIN;
-- Add presentation tokens only. Existing v1 rows remain valid and unchanged.
CREATE OR REPLACE FUNCTION public.ocs_staff_claim_view_configuration_safe(value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE keys text[]; schema_version integer;
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  SELECT array_agg(key ORDER BY key) INTO keys FROM jsonb_object_keys(value) key;
  IF keys IS DISTINCT FROM ARRAY['clientId','columns','q','schemaVersion','sort','status']::text[] THEN RETURN false; END IF;
  IF value->'schemaVersion' NOT IN ('1'::jsonb,'2'::jsonb) OR value->'schemaVersion' IS NULL THEN RETURN false; END IF;
  schema_version=CASE WHEN value->'schemaVersion'='1'::jsonb THEN 1 ELSE 2 END;
  IF jsonb_typeof(value->'q') IS DISTINCT FROM 'string' OR length(value->>'q')>100 OR (value->>'q') ~ '[[:cntrl:]]'
    OR jsonb_typeof(value->'status') IS DISTINCT FROM 'string' OR value->>'status' NOT IN ('','open','closed')
    OR jsonb_typeof(value->'sort') IS DISTINCT FROM 'string' OR value->>'sort' NOT IN ('updated_desc','loss_date_desc','loss_date_asc','client_asc')
    OR NOT (value->'clientId'='null'::jsonb OR (jsonb_typeof(value->'clientId')='string' AND value->>'clientId' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'))
    OR jsonb_typeof(value->'columns') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(value->'columns') NOT BETWEEN 1 AND (CASE WHEN schema_version=1 THEN 7 ELSE 17 END) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(value->'columns') item WHERE jsonb_typeof(item)<>'string') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(value->'columns') item WHERE item NOT IN ('claimNumber','clientName','lossType','lossDate','region','stage','status') AND NOT (schema_version=2 AND item ~ '^custom:[a-z][a-z0-9_]{1,47}$')) THEN RETURN false; END IF;
  IF (SELECT count(*) FROM jsonb_array_elements_text(value->'columns') item WHERE item ~ '^custom:')>10 THEN RETURN false; END IF;
  RETURN (SELECT count(*)=count(DISTINCT item) FROM jsonb_array_elements_text(value->'columns') item);
END $$;
COMMIT;
