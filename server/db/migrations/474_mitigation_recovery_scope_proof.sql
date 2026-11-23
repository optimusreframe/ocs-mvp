BEGIN;
-- Historical read correlation is metadata, never an authentication factor.
-- A current, scoped, active Cookie session must prove the same original identity/Partner tuple.
CREATE FUNCTION app_match_mitigation_recovery_scope(p_current_hash bytea,p_previous_scope text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_partner uuid;
BEGIN
 IF p_current_hash IS NULL OR octet_length(p_current_hash)<>32 OR p_previous_scope IS NULL
  OR length(p_previous_scope)<>46 OR p_previous_scope !~ '^m1\.[A-Za-z0-9_-]{43}$' THEN RETURN false;END IF;
 IF NOT public.app_lock_mitigation_session(p_current_hash) THEN RETURN false;END IF;
 SELECT s.partner_id INTO current_partner FROM public.mitigation_sessions s
 WHERE s.token_hash=p_current_hash AND s.agency_id=public.app_current_agency()
  AND s.identity_id=nullif(current_setting('ocs.actor_id',true),'')::uuid;
 IF current_partner IS NULL THEN RETURN false;END IF;
 RETURN EXISTS(
  SELECT 1 FROM public.mitigation_sessions historical
  WHERE historical.agency_id=public.app_current_agency()
   AND historical.identity_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
   AND historical.partner_id=current_partner
   AND 'm1.'||rtrim(translate(encode(sha256(convert_to('ocs:mitigation-read-scope:v1','UTF8')||decode('00','hex')||historical.token_hash),'base64'),'+/','-_'),'=')=p_previous_scope
 );
END $$;
REVOKE ALL ON FUNCTION app_match_mitigation_recovery_scope(bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_match_mitigation_recovery_scope(bytea,text) TO ocs_app;
COMMENT ON FUNCTION app_match_mitigation_recovery_scope(bytea,text) IS 'Boolean historical read-scope ownership under a current active scoped Mitigation session. Expired/revoked historical sessions are not reactivated. No token/hash/identity output, row creation, new TTL or independent purge policy.';
COMMIT;
