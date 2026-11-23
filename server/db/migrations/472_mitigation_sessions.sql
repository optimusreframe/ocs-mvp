BEGIN;
-- Dedicated opaque sessions. Authentication proof remains the trusted adapter's responsibility.
-- No principal/link creation, credentials, provider choice, independent physical purge or legal policy.
CREATE TABLE mitigation_sessions (
 token_hash bytea PRIMARY KEY CHECK(octet_length(token_hash)=32),
 agency_id uuid NOT NULL,
 partner_id uuid NOT NULL,
 identity_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 FOREIGN KEY(agency_id,partner_id,identity_id) REFERENCES mitigation_partner_identities(agency_id,partner_id,identity_id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '8 hours'),
 CHECK(revoked_at IS NULL OR revoked_at>=created_at)
);
CREATE INDEX mitigation_sessions_identity_idx ON mitigation_sessions(agency_id,identity_id,partner_id);
ALTER TABLE mitigation_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE mitigation_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY mitigation_session_tenant ON mitigation_sessions USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON mitigation_sessions FROM PUBLIC,ocs_app;
CREATE FUNCTION app_create_mitigation_session(p_hash bytea,p_agency_id uuid,p_partner_id uuid,p_identity_id uuid,p_expires_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE inserted boolean:=false;
BEGIN
 IF p_hash IS NULL OR octet_length(p_hash)<>32 OR p_agency_id IS NULL OR p_partner_id IS NULL OR p_identity_id IS NULL
  OR p_agency_id IS DISTINCT FROM public.app_current_agency()
  OR p_identity_id IS DISTINCT FROM nullif(current_setting('ocs.actor_id',true),'')::uuid
  OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()+interval '30 seconds' OR p_expires_at>clock_timestamp()+interval '8 hours' THEN RETURN false;END IF;
 IF NOT public.app_lock_mitigation_identity(p_agency_id,p_partner_id,p_identity_id) THEN RETURN false;END IF;
 INSERT INTO public.mitigation_sessions(token_hash,agency_id,partner_id,identity_id,expires_at)VALUES(p_hash,p_agency_id,p_partner_id,p_identity_id,p_expires_at)
 ON CONFLICT(token_hash)DO NOTHING RETURNING true INTO inserted;
 RETURN coalesce(inserted,false);
END $$;
CREATE FUNCTION app_resolve_mitigation_session(p_hash bytea)
RETURNS TABLE(identity_id uuid,agency_id uuid,partner_id uuid) LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.identity_id,s.agency_id,s.partner_id FROM public.mitigation_sessions s
 JOIN public.mitigation_partner_identities i ON i.agency_id=s.agency_id AND i.partner_id=s.partner_id AND i.identity_id=s.identity_id AND i.status='active'
 JOIN public.mitigation_partners p ON p.agency_id=s.agency_id AND p.id=s.partner_id AND p.status='active'
 JOIN public.agencies a ON a.id=s.agency_id AND a.status='active'
 JOIN public.auth_principals principal ON principal.id=s.identity_id AND principal.status='active'
 WHERE s.token_hash=p_hash AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
$$;
CREATE FUNCTION app_lock_mitigation_session(p_hash bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n bigint:=0;
BEGIN
 PERFORM 1 FROM public.mitigation_sessions s
 JOIN public.mitigation_partner_identities i ON i.agency_id=s.agency_id AND i.partner_id=s.partner_id AND i.identity_id=s.identity_id AND i.status='active'
 JOIN public.mitigation_partners p ON p.agency_id=s.agency_id AND p.id=s.partner_id AND p.status='active'
 JOIN public.agencies a ON a.id=s.agency_id AND a.status='active'
 JOIN public.auth_principals principal ON principal.id=s.identity_id AND principal.status='active'
 WHERE s.token_hash=p_hash AND s.agency_id=public.app_current_agency() AND s.identity_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
  AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 FOR SHARE OF s,i,p,a,principal;
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n=1;
END $$;
CREATE FUNCTION app_revoke_mitigation_session(p_hash bytea,p_agency_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE revoked boolean:=false;
BEGIN
 IF p_hash IS NULL OR octet_length(p_hash)<>32 OR p_agency_id IS NULL THEN RETURN false;END IF;
 UPDATE public.mitigation_sessions SET revoked_at=clock_timestamp()WHERE token_hash=p_hash AND agency_id=p_agency_id AND revoked_at IS NULL RETURNING true INTO revoked;
 RETURN coalesce(revoked,false);
END $$;
REVOKE ALL ON FUNCTION app_create_mitigation_session(bytea,uuid,uuid,uuid,timestamptz),app_resolve_mitigation_session(bytea),app_lock_mitigation_session(bytea),app_revoke_mitigation_session(bytea,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_create_mitigation_session(bytea,uuid,uuid,uuid,timestamptz),app_resolve_mitigation_session(bytea),app_lock_mitigation_session(bytea),app_revoke_mitigation_session(bytea,uuid) TO ocs_app;
COMMENT ON TABLE mitigation_sessions IS 'Hashed opaque Mitigation session bindings, current-party revalidation and explicit revocation. Trusted application SQL boundary; issuance requires upstream verified identity. mitigation_identity_binding class, no independent physical purge.';
COMMIT;
