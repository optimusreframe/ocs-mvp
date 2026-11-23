BEGIN;

-- Pre-authentication login state. Raw state, nonce, PKCE verifier, tokens, and
-- cookies are never stored here; the application keeps transaction details
-- in an authenticated, encrypted HttpOnly cookie.
CREATE TABLE auth_login_transactions (
  state_hash bytea PRIMARY KEY CHECK (octet_length(state_hash) = 32),
  purpose text NOT NULL CHECK (purpose IN ('staff','policyholder','mitigation')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes'),
  CHECK (consumed_at IS NULL OR consumed_at >= created_at)
);

CREATE INDEX auth_login_transactions_expiry_idx ON auth_login_transactions(expires_at);

CREATE FUNCTION app_create_auth_login_transaction(p_state_hash bytea,p_purpose text,p_expires_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE inserted boolean := false;
BEGIN
  IF p_state_hash IS NULL OR octet_length(p_state_hash) <> 32
    OR p_purpose IS NULL OR p_purpose NOT IN ('staff','policyholder','mitigation')
    OR p_expires_at IS NULL OR p_expires_at <= clock_timestamp() + interval '30 seconds'
    OR p_expires_at > clock_timestamp() + interval '10 minutes' THEN
    RETURN false;
  END IF;
  INSERT INTO public.auth_login_transactions(state_hash,purpose,expires_at)
    VALUES(p_state_hash,p_purpose,p_expires_at)
    ON CONFLICT(state_hash) DO NOTHING
    RETURNING true INTO inserted;
  RETURN coalesce(inserted,false);
END
$$;

CREATE FUNCTION app_consume_auth_login_transaction(p_state_hash bytea,p_purpose text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE consumed boolean := false;
BEGIN
  IF p_state_hash IS NULL OR octet_length(p_state_hash) <> 32
    OR p_purpose IS NULL OR p_purpose NOT IN ('staff','policyholder','mitigation') THEN
    RETURN false;
  END IF;
  UPDATE public.auth_login_transactions transaction
    SET consumed_at = clock_timestamp()
    WHERE transaction.state_hash = p_state_hash
      AND transaction.purpose = p_purpose
      AND transaction.consumed_at IS NULL
      AND transaction.expires_at > clock_timestamp()
    RETURNING true INTO consumed;
  RETURN coalesce(consumed,false);
END
$$;

CREATE FUNCTION app_prune_auth_login_transactions(retain_after timestamptz)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE removed integer := 0;
BEGIN
  IF retain_after IS NULL OR retain_after > clock_timestamp() - interval '10 minutes' THEN
    RETURN 0;
  END IF;
  DELETE FROM public.auth_login_transactions
    WHERE expires_at < retain_after OR consumed_at < retain_after;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END
$$;

REVOKE ALL ON FUNCTION app_create_auth_login_transaction(bytea,text,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_consume_auth_login_transaction(bytea,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_prune_auth_login_transactions(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_create_auth_login_transaction(bytea,text,timestamptz) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_consume_auth_login_transaction(bytea,text) TO ocs_app;
COMMENT ON TABLE auth_login_transactions IS
  'Short-lived, one-use hashes for pre-authentication OIDC state; no secrets, tokens, cookies, or identity claims are stored.';

COMMIT;
