BEGIN;

-- A provider version is retired durably before any external deletion. This
-- tombstone fences a delayed CAS/credential write from making the version live
-- again after the janitor has proved it is not the current refresh token.
CREATE TABLE public.portal_gmail_refresh_token_retirements (
  agency_id uuid NOT NULL REFERENCES public.agencies(id) ON DELETE RESTRICT,
  secret_reference text NOT NULL,
  secret_version_id text NOT NULL CHECK(secret_version_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  observed_created_at timestamptz NOT NULL,
  retired_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id uuid NOT NULL CHECK(actor_id='00000000-0000-4000-8000-000000000021'),
  PRIMARY KEY(agency_id,secret_reference,secret_version_id),
  CHECK(secret_reference='ocs/tenants/'||agency_id::text||'/portal-delivery/gmail/gmail-refresh-token')
);
ALTER TABLE public.portal_gmail_refresh_token_retirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_gmail_refresh_token_retirements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_gmail_refresh_token_retirements
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.portal_gmail_refresh_token_retirements FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT(agency_id,provider,status,secret_references) ON public.portal_provider_credentials TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,db_role,worker_actor_id,status) ON public.portal_delivery_worker_identities TO ocs_portal_delivery_transition;
GRANT SELECT(id,status) ON public.agencies TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,secret_reference,secret_version_id,observed_created_at,retired_at,actor_id),
  INSERT(agency_id,secret_reference,secret_version_id,observed_created_at,actor_id)
  ON public.portal_gmail_refresh_token_retirements TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reject_portal_gmail_refresh_token_retirement_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION 'Gmail refresh-token retirement history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_gmail_refresh_token_retirement_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_gmail_refresh_token_retirements_immutable
  BEFORE UPDATE OR DELETE ON public.portal_gmail_refresh_token_retirements
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_gmail_refresh_token_retirement_mutation();

CREATE FUNCTION public.guard_portal_gmail_refresh_token_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  reference_value text;
  version_value text;
BEGIN
  IF current_user<>'ocs_portal_delivery_transition' THEN
    RAISE EXCEPTION 'Gmail secret reference guard authority is invalid' USING ERRCODE='42501';
  END IF;
  IF NEW.provider<>'gmail' OR jsonb_typeof(NEW.secret_references)<>'object'
    OR jsonb_typeof(NEW.secret_references->'refreshToken')<>'object' THEN
    RETURN NEW;
  END IF;
  reference_value:=NEW.secret_references->'refreshToken'->>'reference';
  version_value:=NEW.secret_references->'refreshToken'->>'versionId';
  IF reference_value IS NULL OR version_value IS NULL THEN RETURN NEW; END IF;
  IF reference_value<>'ocs/tenants/'||NEW.agency_id::text||'/portal-delivery/gmail/gmail-refresh-token'
    OR version_value !~ '^[A-Za-z0-9._:-]{1,128}$' THEN
    RAISE EXCEPTION 'Gmail secret reference is invalid' USING ERRCODE='42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.agency_id::text||':'||reference_value||':'||version_value,0));
  IF EXISTS(SELECT 1 FROM public.portal_gmail_refresh_token_retirements retired
    WHERE retired.agency_id=NEW.agency_id AND retired.secret_reference=reference_value
      AND retired.secret_version_id=version_value) THEN
    RAISE EXCEPTION 'Gmail refresh-token version has been retired' USING ERRCODE='40001';
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.guard_portal_gmail_refresh_token_reference() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.guard_portal_gmail_refresh_token_reference() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_gmail_refresh_token_reference_guard
  BEFORE INSERT OR UPDATE OF secret_references,status ON public.portal_provider_credentials
  FOR EACH ROW EXECUTE FUNCTION public.guard_portal_gmail_refresh_token_reference();

CREATE FUNCTION public.app_retire_portal_gmail_refresh_token_version(
  p_agency_id uuid,p_secret_reference text,p_secret_version_id text,p_observed_created_at timestamptz
) RETURNS TABLE(agency_id uuid,secret_reference text,secret_version_id text,retired boolean,retired_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  actor uuid:='00000000-0000-4000-8000-000000000021'::uuid;
  current_version text;
  saved public.portal_gmail_refresh_token_retirements%ROWTYPE;
BEGIN
  IF current_user<>'ocs_portal_delivery_transition'
    OR (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR NOT pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM actor::text
    OR p_secret_reference IS DISTINCT FROM 'ocs/tenants/'||p_agency_id::text||'/portal-delivery/gmail/gmail-refresh-token'
    OR p_secret_version_id IS NULL OR p_secret_version_id !~ '^[A-Za-z0-9._:-]{1,128}$'
    OR p_observed_created_at IS NULL OR p_observed_created_at>clock_timestamp()+interval '5 minutes' THEN
    RAISE EXCEPTION 'Gmail refresh-token retirement request is invalid' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.portal_delivery_worker_identities identity
    JOIN public.agencies agency ON agency.id=identity.agency_id
    WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user
      AND identity.worker_actor_id=actor AND identity.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant portal worker is required' USING ERRCODE='42501';
  END IF;
  SELECT item.secret_references->'refreshToken'->>'versionId' INTO current_version
    FROM public.portal_provider_credentials item
    WHERE item.agency_id=p_agency_id AND item.provider='gmail' AND item.status<>'revoked'
    FOR UPDATE;
  -- Match the rotation CAS lock order (credential row, then version lock) so
  -- retirement cannot deadlock a worker committing the same credential.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_agency_id::text||':'||p_secret_reference||':'||p_secret_version_id,0));
  IF current_version=p_secret_version_id THEN
    RETURN QUERY SELECT p_agency_id,p_secret_reference,p_secret_version_id,false,NULL::timestamptz;
    RETURN;
  END IF;
  IF p_observed_created_at>clock_timestamp()-interval '24 hours' THEN
    RETURN QUERY SELECT p_agency_id,p_secret_reference,p_secret_version_id,false,NULL::timestamptz;
    RETURN;
  END IF;
  INSERT INTO public.portal_gmail_refresh_token_retirements(agency_id,secret_reference,secret_version_id,observed_created_at,actor_id)
    VALUES(p_agency_id,p_secret_reference,p_secret_version_id,p_observed_created_at,actor)
    ON CONFLICT ON CONSTRAINT portal_gmail_refresh_token_retirements_pkey DO NOTHING;
  SELECT item.* INTO saved FROM public.portal_gmail_refresh_token_retirements item
    WHERE item.agency_id=p_agency_id AND item.secret_reference=p_secret_reference AND item.secret_version_id=p_secret_version_id;
  RETURN QUERY SELECT p_agency_id,p_secret_reference,p_secret_version_id,true,saved.retired_at;
END $$;
ALTER FUNCTION public.app_retire_portal_gmail_refresh_token_version(uuid,text,text,timestamptz) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_retire_portal_gmail_refresh_token_version(uuid,text,text,timestamptz)
  FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_retire_portal_gmail_refresh_token_version(uuid,text,text,timestamptz)
  TO ocs_portal_delivery_worker;
COMMENT ON FUNCTION public.app_retire_portal_gmail_refresh_token_version(uuid,text,text,timestamptz) IS
  'Tenant-scoped Gmail secret-version tombstone. Fences concurrent or delayed credential writes before an exact immutable-version deletion; only versions observed older than 24 hours and not current may be retired.';

COMMIT;
