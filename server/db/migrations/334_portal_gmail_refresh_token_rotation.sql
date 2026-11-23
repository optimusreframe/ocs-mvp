BEGIN;

CREATE TABLE public.portal_gmail_refresh_token_rotation_events (
  agency_id uuid NOT NULL REFERENCES public.agencies(id) ON DELETE RESTRICT,
  rotation_id uuid NOT NULL,
  prior_credential_version text NOT NULL CHECK(prior_credential_version ~ '^[A-Za-z0-9._:-]{1,128}$'),
  next_credential_version text NOT NULL CHECK(next_credential_version ~ '^[A-Za-z0-9._:-]{1,128}$'),
  prior_secret_version_id text NOT NULL CHECK(prior_secret_version_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  next_secret_version_id text NOT NULL CHECK(next_secret_version_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  actor_id uuid NOT NULL CHECK(actor_id='00000000-0000-4000-8000-000000000021'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,rotation_id),
  CHECK(prior_credential_version<>next_credential_version),
  CHECK(prior_secret_version_id<>next_secret_version_id)
);
ALTER TABLE public.portal_gmail_refresh_token_rotation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_gmail_refresh_token_rotation_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_gmail_refresh_token_rotation_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.portal_gmail_refresh_token_rotation_events FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT(agency_id,rotation_id,prior_credential_version,next_credential_version,prior_secret_version_id,next_secret_version_id,actor_id,occurred_at),
  INSERT(agency_id,rotation_id,prior_credential_version,next_credential_version,prior_secret_version_id,next_secret_version_id,actor_id)
  ON public.portal_gmail_refresh_token_rotation_events TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,provider,credential_version,secret_references,status,version)
  ON public.portal_provider_credentials TO ocs_portal_delivery_transition;
GRANT UPDATE(credential_version,secret_references,version,updated_by,updated_at)
  ON public.portal_provider_credentials TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,db_role,worker_actor_id,status) ON public.portal_delivery_worker_identities TO ocs_portal_delivery_transition;
GRANT SELECT(id,status) ON public.agencies TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reject_portal_gmail_refresh_token_rotation_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION 'Gmail refresh-token rotation history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_gmail_refresh_token_rotation_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_gmail_refresh_token_rotation_events_immutable
  BEFORE UPDATE OR DELETE ON public.portal_gmail_refresh_token_rotation_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_gmail_refresh_token_rotation_mutation();

CREATE FUNCTION public.app_commit_portal_gmail_refresh_token_rotation(
  p_agency_id uuid,
  p_rotation_id uuid,
  p_expected_credential_version text,
  p_next_credential_version text,
  p_prior_secret_version_id text,
  p_secret_version_id text
) RETURNS TABLE(
  agency_id uuid,
  rotation_id uuid,
  expected_credential_version text,
  credential_version text,
  secret_version_id text,
  persisted boolean
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  worker_actor uuid:='00000000-0000-4000-8000-000000000021'::uuid;
  existing public.portal_gmail_refresh_token_rotation_events%ROWTYPE;
  credential public.portal_provider_credentials%ROWTYPE;
  expected_reference text;
BEGIN
  IF current_user<>'ocs_portal_delivery_transition'
    OR (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR NOT pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text
    OR p_rotation_id IS NULL
    OR p_expected_credential_version IS NULL OR p_expected_credential_version !~ '^[A-Za-z0-9._:-]{1,128}$'
    OR p_next_credential_version IS NULL OR p_next_credential_version !~ '^[A-Za-z0-9._:-]{1,128}$'
    OR p_expected_credential_version=p_next_credential_version
    OR p_prior_secret_version_id IS NULL OR p_prior_secret_version_id !~ '^[A-Za-z0-9._:-]{1,128}$'
    OR p_secret_version_id IS NULL OR p_secret_version_id !~ '^[A-Za-z0-9._:-]{1,128}$'
    OR p_prior_secret_version_id=p_secret_version_id THEN
    RAISE EXCEPTION 'Gmail refresh-token rotation is invalid' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(
    SELECT 1 FROM public.portal_delivery_worker_identities identity
    JOIN public.agencies agency ON agency.id=identity.agency_id
    WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user
      AND identity.worker_actor_id=worker_actor AND identity.status='active' AND agency.status='active'
  ) THEN
    RAISE EXCEPTION 'active tenant portal worker is required' USING ERRCODE='42501';
  END IF;

  SELECT event.* INTO existing FROM public.portal_gmail_refresh_token_rotation_events event
    WHERE event.agency_id=p_agency_id AND event.rotation_id=p_rotation_id;
  IF FOUND THEN
    IF existing.prior_credential_version<>p_expected_credential_version
      OR existing.next_credential_version<>p_next_credential_version
      OR existing.prior_secret_version_id<>p_prior_secret_version_id
      OR existing.next_secret_version_id<>p_secret_version_id THEN
      RAISE EXCEPTION 'Gmail refresh-token rotation replay conflicts' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT p_agency_id,p_rotation_id,p_expected_credential_version,
      p_next_credential_version,p_secret_version_id,true;
    RETURN;
  END IF;

  SELECT item.* INTO credential FROM public.portal_provider_credentials item
    WHERE item.agency_id=p_agency_id AND item.provider='gmail' FOR UPDATE;
  expected_reference:='ocs/tenants/'||p_agency_id::text||'/portal-delivery/gmail/gmail-refresh-token';
  IF NOT FOUND OR credential.status<>'active' OR credential.credential_version<>p_expected_credential_version
    OR jsonb_typeof(credential.secret_references)<>'object'
    OR jsonb_typeof(credential.secret_references->'refreshToken')<>'object'
    OR credential.secret_references->'refreshToken'->>'reference'<>expected_reference
    OR credential.secret_references->'refreshToken'->>'versionId'<>p_prior_secret_version_id THEN
    RAISE EXCEPTION 'Gmail refresh-token credential changed' USING ERRCODE='40001';
  END IF;

  UPDATE public.portal_provider_credentials item SET
    credential_version=p_next_credential_version,
    secret_references=jsonb_set(item.secret_references,'{refreshToken,versionId}',to_jsonb(p_secret_version_id),false),
    version=item.version+1,updated_by=worker_actor,updated_at=clock_timestamp()
    WHERE item.agency_id=p_agency_id AND item.provider='gmail' AND item.version=credential.version;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gmail refresh-token credential changed' USING ERRCODE='40001'; END IF;

  INSERT INTO public.portal_gmail_refresh_token_rotation_events(
    agency_id,rotation_id,prior_credential_version,next_credential_version,
    prior_secret_version_id,next_secret_version_id,actor_id
  ) VALUES(p_agency_id,p_rotation_id,p_expected_credential_version,p_next_credential_version,
    p_prior_secret_version_id,p_secret_version_id,worker_actor);

  RETURN QUERY SELECT p_agency_id,p_rotation_id,p_expected_credential_version,
    p_next_credential_version,p_secret_version_id,true;
END $$;
ALTER FUNCTION public.app_commit_portal_gmail_refresh_token_rotation(uuid,uuid,text,text,text,text)
  OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_commit_portal_gmail_refresh_token_rotation(uuid,uuid,text,text,text,text)
  FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_commit_portal_gmail_refresh_token_rotation(uuid,uuid,text,text,text,text)
  TO ocs_portal_delivery_worker;
COMMENT ON FUNCTION public.app_commit_portal_gmail_refresh_token_rotation(uuid,uuid,text,text,text,text) IS
  'Tenant worker CAS for a Gmail refresh token already staged as an immutable secret version. Stores no token bytes, fences credential and secret versions, supports exact idempotent replay, and records append-only metadata.';

COMMIT;
