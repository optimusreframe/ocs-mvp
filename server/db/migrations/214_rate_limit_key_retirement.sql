BEGIN;

CREATE TABLE ocs_rate_limit_retired_keys (
  key_version text PRIMARY KEY CHECK (key_version ~ '^[A-Za-z0-9._-]{1,32}$'),
  retired_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ocs_rate_limit_retired_keys FROM PUBLIC, ocs_app;

CREATE FUNCTION app_is_rate_limit_key_retired(p_key_version text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.ocs_rate_limit_retired_keys WHERE key_version=p_key_version)
$$;
REVOKE ALL ON FUNCTION app_is_rate_limit_key_retired(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_is_rate_limit_key_retired(text) TO ocs_app;

CREATE FUNCTION app_retire_rate_limit_key(p_key_version text)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE retired timestamptz;
BEGIN
  IF p_key_version IS NULL OR p_key_version !~ '^[A-Za-z0-9._-]{1,32}$' THEN
    RAISE EXCEPTION 'invalid rate-limit key version' USING ERRCODE='22023';
  END IF;

  -- Drain all in-flight writers before counting. Once committed, the trigger
  -- below rejects any legacy instance that attempts to write this version.
  LOCK TABLE public.ocs_rate_limit_windows IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (
    SELECT 1 FROM public.ocs_rate_limit_windows
    WHERE key_version=p_key_version AND expires_at>clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'rate-limit key version still has active windows' USING ERRCODE='55000';
  END IF;

  INSERT INTO public.ocs_rate_limit_retired_keys(key_version)
  VALUES (p_key_version)
  ON CONFLICT (key_version) DO NOTHING;
  SELECT key.retired_at INTO retired
  FROM public.ocs_rate_limit_retired_keys AS key
  WHERE key.key_version=p_key_version;
  RETURN retired;
END
$$;
REVOKE ALL ON FUNCTION app_retire_rate_limit_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_retire_rate_limit_key(text) TO ocs_admin;

CREATE FUNCTION app_reject_retired_rate_limit_key_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.ocs_rate_limit_retired_keys
    WHERE key_version=NEW.key_version
  ) THEN
    RAISE EXCEPTION 'rate-limit key version is retired' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app_reject_retired_rate_limit_key_write() FROM PUBLIC;
CREATE TRIGGER ocs_rate_limit_reject_retired_key_write
  BEFORE INSERT OR UPDATE ON ocs_rate_limit_windows
  FOR EACH ROW EXECUTE FUNCTION app_reject_retired_rate_limit_key_write();

COMMIT;
