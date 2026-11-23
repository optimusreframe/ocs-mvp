BEGIN;

-- Tenant administrators review only opaque secret references and safe provider
-- metadata. Approval never activates delivery: secret versions must be verified
-- by a future production custody adapter first.
CREATE TABLE public.portal_provider_credential_requests (
  agency_id uuid NOT NULL REFERENCES public.agencies(id),
  request_id uuid NOT NULL DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK(provider IN ('gmail','vonage')),
  operation text NOT NULL CHECK(operation IN ('connect','rotate','revoke')),
  credential_version text NOT NULL CHECK(credential_version ~ '^[A-Za-z0-9._:-]{1,128}$'),
  public_config jsonb NOT NULL CHECK(jsonb_typeof(public_config)='object' AND octet_length(public_config::text)<=4096),
  secret_references jsonb NOT NULL CHECK(jsonb_typeof(secret_references)='object' AND octet_length(secret_references::text)<=4096),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  requested_by uuid NOT NULL,
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_at timestamptz,
  PRIMARY KEY(agency_id,request_id),
  CHECK((status='pending' AND reviewed_by IS NULL AND decided_at IS NULL)
    OR (status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND decided_at IS NOT NULL AND reviewed_by<>requested_by))
);
CREATE UNIQUE INDEX portal_provider_one_pending_request
  ON public.portal_provider_credential_requests(agency_id,provider) WHERE status='pending';
CREATE INDEX portal_provider_request_page
  ON public.portal_provider_credential_requests(agency_id,created_at DESC,request_id DESC);

CREATE TABLE public.portal_provider_credentials (
  agency_id uuid NOT NULL REFERENCES public.agencies(id),
  provider text NOT NULL CHECK(provider IN ('gmail','vonage')),
  credential_version text NOT NULL CHECK(credential_version ~ '^[A-Za-z0-9._:-]{1,128}$'),
  public_config jsonb NOT NULL CHECK(jsonb_typeof(public_config)='object' AND octet_length(public_config::text)<=4096),
  secret_references jsonb NOT NULL CHECK(jsonb_typeof(secret_references)='object' AND octet_length(secret_references::text)<=4096),
  status text NOT NULL CHECK(status IN ('awaiting_verification','active','revoked')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,provider)
);

ALTER TABLE public.portal_provider_credential_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_provider_credential_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_provider_credential_requests
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.portal_provider_credential_requests FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT(agency_id,user_id,role,status) ON public.memberships TO ocs_portal_delivery_transition;
GRANT SELECT(id,status) ON public.agencies TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,request_id,provider,operation,credential_version,public_config,secret_references,status,version,requested_by,reviewed_by,created_at,decided_at),
  INSERT(agency_id,request_id,provider,operation,credential_version,public_config,secret_references,status,version,requested_by),
  UPDATE(status,version,reviewed_by,decided_at)
  ON public.portal_provider_credential_requests TO ocs_portal_delivery_transition;

ALTER TABLE public.portal_provider_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_provider_credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_provider_credentials
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.portal_provider_credentials FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT(agency_id,provider,credential_version,public_config,secret_references,status,version,updated_by,updated_at),
  INSERT(agency_id,provider,credential_version,public_config,secret_references,status,version,updated_by),
  UPDATE(credential_version,public_config,secret_references,status,version,updated_by,updated_at)
  ON public.portal_provider_credentials TO ocs_portal_delivery_transition;

CREATE TABLE public.portal_provider_credential_events (
  agency_id uuid NOT NULL,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  provider text NOT NULL CHECK(provider IN ('gmail','vonage')),
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK(event_type IN ('request_submitted','request_approved','request_rejected')),
  request_version integer NOT NULL CHECK(request_version>0),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,event_id),
  FOREIGN KEY(agency_id,request_id) REFERENCES public.portal_provider_credential_requests(agency_id,request_id) ON DELETE RESTRICT
);
ALTER TABLE public.portal_provider_credential_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_provider_credential_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_provider_credential_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.portal_provider_credential_events FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT INSERT(agency_id,request_id,provider,actor_id,event_type,request_version)
  ON public.portal_provider_credential_events TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reject_portal_provider_credential_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') OR (TG_OP='INSERT' AND pg_trigger_depth()<2) THEN
    RAISE EXCEPTION 'portal provider credential events are append-only' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_provider_credential_event_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_provider_credential_events_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON public.portal_provider_credential_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_provider_credential_event_mutation();

CREATE FUNCTION public.app_record_portal_provider_credential_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_text text; event_name text;
BEGIN
  actor_text:=current_setting('ocs.actor_id',true);
  IF current_user<>'ocs_portal_delivery_transition' OR NEW.agency_id IS DISTINCT FROM app_current_agency()
    OR actor_text IS NULL OR actor_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'portal provider credential actor is not authorized' USING ERRCODE='42501';
  END IF;
  event_name:=CASE WHEN TG_OP='INSERT' THEN 'request_submitted'
    WHEN NEW.status='approved' THEN 'request_approved' ELSE 'request_rejected' END;
  INSERT INTO public.portal_provider_credential_events(agency_id,request_id,provider,actor_id,event_type,request_version)
    VALUES(NEW.agency_id,NEW.request_id,NEW.provider,actor_text::uuid,event_name,NEW.version);
  RETURN NEW;
END $$;
ALTER FUNCTION public.app_record_portal_provider_credential_event() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_record_portal_provider_credential_event() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_provider_credential_event_insert
  AFTER INSERT ON public.portal_provider_credential_requests
  FOR EACH ROW EXECUTE FUNCTION public.app_record_portal_provider_credential_event();
CREATE TRIGGER portal_provider_credential_event_decision
  AFTER UPDATE OF status ON public.portal_provider_credential_requests
  FOR EACH ROW WHEN(OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.app_record_portal_provider_credential_event();

CREATE FUNCTION public.portal_provider_credential_config_is_valid(p_agency_id uuid,p_provider text,p_public jsonb,p_refs jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE root text:='ocs/tenants/'||p_agency_id::text||'/portal-delivery/';
BEGIN
  IF p_agency_id IS NULL OR jsonb_typeof(p_public)<>'object' OR jsonb_typeof(p_refs)<>'object'
    OR octet_length(p_public::text)>4096 OR octet_length(p_refs::text)>4096 THEN RETURN false; END IF;
  IF p_provider='gmail' THEN
    RETURN (SELECT count(*)=2 FROM jsonb_object_keys(p_public)) AND p_public ? 'clientId' AND p_public ? 'fromAddress'
      AND jsonb_typeof(p_public->'clientId')='string' AND length(p_public->>'clientId') BETWEEN 8 AND 512
      AND p_public->>'clientId' !~ '[[:cntrl:][:space:]]'
      AND jsonb_typeof(p_public->'fromAddress')='string' AND length(p_public->>'fromAddress') BETWEEN 3 AND 254
      AND p_public->>'fromAddress'=lower(btrim(p_public->>'fromAddress'))
      AND p_public->>'fromAddress' ~ '^[^[:space:]@]+@[^[:space:]@]+\.[A-Za-z]{2,63}$'
      AND (SELECT count(*)=2 FROM jsonb_object_keys(p_refs)) AND p_refs ? 'clientSecret' AND p_refs ? 'refreshToken'
      AND jsonb_typeof(p_refs->'clientSecret')='object' AND (SELECT count(*)=2 FROM jsonb_object_keys(p_refs->'clientSecret'))
      AND p_refs->'clientSecret' ? 'reference' AND p_refs->'clientSecret' ? 'versionId'
      AND p_refs->'clientSecret'->>'reference'=root||'gmail/gmail-client-secret'
      AND p_refs->'clientSecret'->>'versionId' ~ '^[A-Za-z0-9._:-]{1,128}$'
      AND jsonb_typeof(p_refs->'refreshToken')='object' AND (SELECT count(*)=2 FROM jsonb_object_keys(p_refs->'refreshToken'))
      AND p_refs->'refreshToken' ? 'reference' AND p_refs->'refreshToken' ? 'versionId'
      AND p_refs->'refreshToken'->>'reference'=root||'gmail/gmail-refresh-token'
      AND p_refs->'refreshToken'->>'versionId' ~ '^[A-Za-z0-9._:-]{1,128}$';
  ELSIF p_provider='vonage' THEN
    RETURN (SELECT count(*)=2 FROM jsonb_object_keys(p_public)) AND p_public ? 'applicationId' AND p_public ? 'senderId'
      AND p_public->>'applicationId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
      AND jsonb_typeof(p_public->'senderId')='string' AND p_public->>'senderId' ~ '^[A-Za-z0-9+.-]{3,40}$'
      AND (SELECT count(*)=1 FROM jsonb_object_keys(p_refs)) AND p_refs ? 'privateKey'
      AND jsonb_typeof(p_refs->'privateKey')='object' AND (SELECT count(*)=2 FROM jsonb_object_keys(p_refs->'privateKey'))
      AND p_refs->'privateKey' ? 'reference' AND p_refs->'privateKey' ? 'versionId'
      AND p_refs->'privateKey'->>'reference'=root||'vonage/vonage-application-private-key'
      AND p_refs->'privateKey'->>'versionId' ~ '^[A-Za-z0-9._:-]{1,128}$';
  END IF;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.portal_provider_credential_config_is_valid(uuid,text,jsonb,jsonb) FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.portal_provider_credential_config_is_valid(uuid,text,jsonb,jsonb) TO ocs_portal_delivery_transition;

CREATE FUNCTION public.app_request_portal_provider_credential(
  p_agency_id uuid,p_provider text,p_operation text,p_credential_version text,p_public_config jsonb,p_secret_references jsonb,p_request_id uuid
) RETURNS TABLE(request_id uuid,provider text,operation text,status text,version integer,credential_version text,public_config jsonb,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; item public.portal_provider_credential_requests%ROWTYPE; existing_status text; existing_version text;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_provider IS NULL OR p_provider NOT IN ('gmail','vonage') OR p_operation IS NULL OR p_operation NOT IN ('connect','rotate','revoke')
    OR p_credential_version IS NULL OR p_credential_version !~ '^[A-Za-z0-9._:-]{1,128}$' OR p_request_id IS NULL
    OR (p_operation='revoke' AND (p_public_config IS DISTINCT FROM '{}'::jsonb OR p_secret_references IS DISTINCT FROM '{}'::jsonb))
    OR (p_operation<>'revoke' AND NOT public.portal_provider_credential_config_is_valid(p_agency_id,p_provider,p_public_config,p_secret_references)) THEN
    RAISE EXCEPTION 'portal provider credential request is invalid' USING ERRCODE='22023';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':portal-provider:'||p_provider,0));
  SELECT credential.status,credential.credential_version INTO existing_status,existing_version FROM public.portal_provider_credentials credential
    WHERE credential.agency_id=p_agency_id AND credential.provider=p_provider FOR SHARE;
  IF (p_operation='connect' AND existing_status IS NOT NULL AND existing_status<>'revoked')
    OR (p_operation='rotate' AND (existing_status IS NULL OR existing_status NOT IN ('active','awaiting_verification')))
    OR (p_operation='revoke' AND (existing_status IS NULL OR existing_status NOT IN ('active','awaiting_verification') OR p_credential_version IS DISTINCT FROM existing_version)) THEN
    RAISE EXCEPTION 'portal provider credential lifecycle changed' USING ERRCODE='23505';
  END IF;
  INSERT INTO public.portal_provider_credential_requests(agency_id,request_id,provider,operation,credential_version,public_config,secret_references,requested_by)
    VALUES(p_agency_id,p_request_id,p_provider,p_operation,p_credential_version,p_public_config,p_secret_references,actor_id)
    RETURNING * INTO item;
  RETURN QUERY SELECT item.request_id,item.provider,item.operation,item.status,item.version,item.credential_version,item.public_config,item.requested_by,item.reviewed_by,item.created_at,item.decided_at;
END $$;

CREATE FUNCTION public.app_list_portal_provider_credential_requests(p_agency_id uuid,p_limit integer,p_before timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL)
RETURNS TABLE(request_id uuid,provider text,operation text,status text,version integer,credential_version text,public_config jsonb,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz,cursor_created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101 OR ((p_before IS NULL) IS DISTINCT FROM (p_before_id IS NULL)) THEN
    RAISE EXCEPTION 'portal provider credential list is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT item.request_id,item.provider,item.operation,item.status,item.version,item.credential_version,item.public_config,item.requested_by,item.reviewed_by,item.created_at,item.decided_at,item.created_at
    FROM public.portal_provider_credential_requests item WHERE item.agency_id=p_agency_id
      AND (p_before IS NULL OR (item.created_at,item.request_id)<(p_before,p_before_id))
    ORDER BY item.created_at DESC,item.request_id DESC LIMIT p_limit;
END $$;

CREATE FUNCTION public.app_get_portal_provider_credential_request(p_agency_id uuid,p_request_id uuid)
RETURNS TABLE(request_id uuid,provider text,operation text,status text,version integer,credential_version text,public_config jsonb,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency() OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'portal provider credential request lookup is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT item.request_id,item.provider,item.operation,item.status,item.version,item.credential_version,item.public_config,item.requested_by,item.reviewed_by,item.created_at,item.decided_at
    FROM public.portal_provider_credential_requests item WHERE item.agency_id=p_agency_id AND item.request_id=p_request_id;
END $$;

CREATE FUNCTION public.app_decide_portal_provider_credential_request(p_agency_id uuid,p_request_id uuid,p_expected_version integer,p_decision text)
RETURNS TABLE(request_id uuid,provider text,operation text,status text,version integer,credential_version text,public_config jsonb,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; item public.portal_provider_credential_requests%ROWTYPE; next_status text;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency() OR p_request_id IS NULL
    OR p_expected_version IS NULL OR p_expected_version<1 OR p_decision NOT IN ('approve','reject') THEN
    RAISE EXCEPTION 'portal provider credential decision is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':portal-provider-request:'||p_request_id::text,0));
  SELECT request.* INTO item FROM public.portal_provider_credential_requests request
    WHERE request.agency_id=p_agency_id AND request.request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal provider credential request not found' USING ERRCODE='P0002'; END IF;
  IF item.version<>p_expected_version OR item.status<>'pending' THEN RAISE EXCEPTION 'portal provider credential request changed' USING ERRCODE='40001'; END IF;
  IF item.requested_by=actor_id THEN RAISE EXCEPTION 'requester cannot review own provider credential request' USING ERRCODE='42501'; END IF;
  next_status:=CASE WHEN p_decision='approve' THEN 'approved' ELSE 'rejected' END;
  IF next_status='approved' THEN
    IF item.operation='revoke' THEN
      UPDATE public.portal_provider_credentials AS credential SET status='revoked',public_config='{}'::jsonb,secret_references='{}'::jsonb,
        credential_version=item.credential_version,version=credential.version+1,updated_by=actor_id,updated_at=clock_timestamp()
        WHERE credential.agency_id=p_agency_id AND credential.provider=item.provider AND credential.status IN ('active','awaiting_verification') AND credential.credential_version=item.credential_version;
      IF NOT FOUND THEN RAISE EXCEPTION 'active provider credential changed' USING ERRCODE='40001'; END IF;
    ELSE
      INSERT INTO public.portal_provider_credentials(agency_id,provider,credential_version,public_config,secret_references,status,version,updated_by)
        VALUES(p_agency_id,item.provider,item.credential_version,item.public_config,item.secret_references,'awaiting_verification',1,actor_id)
      ON CONFLICT ON CONSTRAINT portal_provider_credentials_pkey DO UPDATE SET credential_version=EXCLUDED.credential_version,public_config=EXCLUDED.public_config,
        secret_references=EXCLUDED.secret_references,status='awaiting_verification',version=portal_provider_credentials.version+1,
        updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp()
      WHERE portal_provider_credentials.status IN ('awaiting_verification','active','revoked');
      IF NOT FOUND THEN RAISE EXCEPTION 'provider credential cannot be replaced' USING ERRCODE='40001'; END IF;
    END IF;
  END IF;
  RETURN QUERY UPDATE public.portal_provider_credential_requests request
    SET status=next_status,version=request.version+1,reviewed_by=actor_id,decided_at=clock_timestamp()
    WHERE request.agency_id=p_agency_id AND request.request_id=p_request_id AND request.version=p_expected_version
    RETURNING request.request_id,request.provider,request.operation,request.status,request.version,request.credential_version,request.public_config,request.requested_by,request.reviewed_by,request.created_at,request.decided_at;
END $$;

ALTER FUNCTION public.app_request_portal_provider_credential(uuid,text,text,text,jsonb,jsonb,uuid) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_list_portal_provider_credential_requests(uuid,integer,timestamptz,uuid) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_get_portal_provider_credential_request(uuid,uuid) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_decide_portal_provider_credential_request(uuid,uuid,integer,text) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_request_portal_provider_credential(uuid,text,text,text,jsonb,jsonb,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_list_portal_provider_credential_requests(uuid,integer,timestamptz,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_get_portal_provider_credential_request(uuid,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_decide_portal_provider_credential_request(uuid,uuid,integer,text) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_request_portal_provider_credential(uuid,text,text,text,jsonb,jsonb,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_list_portal_provider_credential_requests(uuid,integer,timestamptz,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_get_portal_provider_credential_request(uuid,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_decide_portal_provider_credential_request(uuid,uuid,integer,text) TO ocs_app;

COMMENT ON TABLE public.portal_provider_credential_requests IS
  'Two-person tenant review of opaque portal provider secret references. Contains no OAuth tokens, API secrets, private keys or message content.';
COMMENT ON TABLE public.portal_provider_credentials IS
  'Tenant provider references; newly approved credentials remain awaiting_verification and cannot be resolved by the delivery worker until custody verifies exact secret versions.';
COMMENT ON TABLE public.portal_provider_credential_events IS
  'Append-only provider-credential lifecycle ledger; excludes credential values, references and provider payloads.';

COMMIT;
