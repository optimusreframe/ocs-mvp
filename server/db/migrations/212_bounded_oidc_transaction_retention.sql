BEGIN;

-- Keep global one-use OIDC state cleanup explicitly bounded and unavailable to
-- the web application role. Callers must select a cutoff at least ten minutes
-- old; no retention interval is assigned here.
CREATE FUNCTION app_prune_auth_login_transactions_batch(p_retain_after timestamptz,p_batch_size integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE removed integer := 0;
BEGIN
  IF p_retain_after IS NULL OR p_retain_after > clock_timestamp() - interval '10 minutes'
    OR p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'invalid OIDC transaction retention batch' USING ERRCODE='22023';
  END IF;
  WITH candidates AS (
    SELECT transaction.state_hash
    FROM public.auth_login_transactions AS transaction
    WHERE transaction.expires_at < p_retain_after OR transaction.consumed_at < p_retain_after
    ORDER BY least(transaction.expires_at,coalesce(transaction.consumed_at,transaction.expires_at)),transaction.state_hash
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.auth_login_transactions AS transaction
  USING candidates
  WHERE transaction.state_hash=candidates.state_hash;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END
$$;

REVOKE ALL ON FUNCTION app_prune_auth_login_transactions_batch(timestamptz,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_prune_auth_login_transactions_batch(timestamptz,integer) TO ocs_admin;
DROP FUNCTION public.app_prune_auth_login_transactions(timestamptz);

COMMIT;
