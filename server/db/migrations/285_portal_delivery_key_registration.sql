BEGIN;

-- Bootstrap a tenant's first delivery-encryption key only after a distinct
-- active administrator approves the configured key ID and its commitment.
CREATE TABLE public.portal_delivery_key_registration_requests (
  agency_id uuid NOT NULL REFERENCES public.agencies(id),
  request_id uuid NOT NULL DEFAULT gen_random_uuid(),
  key_id text NOT NULL CHECK(key_id ~ '^[A-Za-z0-9._-]{1,32}$'),
  key_commitment bytea NOT NULL CHECK(octet_length(key_commitment)=32),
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
CREATE UNIQUE INDEX portal_delivery_one_pending_key_registration
  ON public.portal_delivery_key_registration_requests(agency_id,key_id) WHERE status='pending';
CREATE INDEX portal_delivery_key_registration_page
  ON public.portal_delivery_key_registration_requests(agency_id,created_at DESC,request_id DESC);

ALTER TABLE public.portal_delivery_key_registration_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_delivery_key_registration_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_delivery_key_registration_requests
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.portal_delivery_key_registration_requests FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT(agency_id,request_id,key_id,key_commitment,status,version,requested_by,reviewed_by,created_at,decided_at),
  INSERT(agency_id,request_id,key_id,key_commitment,status,version,requested_by),
  UPDATE(status,version,reviewed_by,decided_at)
  ON public.portal_delivery_key_registration_requests TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,user_id,role,status) ON public.memberships TO ocs_portal_delivery_transition;
GRANT SELECT(id,status) ON public.agencies TO ocs_portal_delivery_transition;

CREATE TABLE public.portal_delivery_key_registration_events (
  agency_id uuid NOT NULL,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK(event_type IN ('request_submitted','request_approved','request_rejected')),
  request_version integer NOT NULL CHECK(request_version>0),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,event_id),
  FOREIGN KEY(agency_id,request_id) REFERENCES public.portal_delivery_key_registration_requests(agency_id,request_id) ON DELETE RESTRICT
);
ALTER TABLE public.portal_delivery_key_registration_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_delivery_key_registration_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_delivery_key_registration_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.portal_delivery_key_registration_events FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT INSERT(agency_id,request_id,actor_id,event_type,request_version)
  ON public.portal_delivery_key_registration_events TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reject_portal_delivery_key_registration_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') OR (TG_OP='INSERT' AND pg_trigger_depth()<2) THEN
    RAISE EXCEPTION 'portal delivery key registration events are append-only' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_delivery_key_registration_event_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_key_registration_events_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON public.portal_delivery_key_registration_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_delivery_key_registration_event_mutation();

CREATE FUNCTION public.app_record_portal_delivery_key_registration_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_text text; event_name text;
BEGIN
  actor_text:=current_setting('ocs.actor_id',true);
  IF current_user<>'ocs_portal_delivery_transition' OR NEW.agency_id IS DISTINCT FROM app_current_agency()
    OR actor_text IS NULL OR actor_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'portal delivery key registration actor is not authorized' USING ERRCODE='42501';
  END IF;
  event_name:=CASE WHEN TG_OP='INSERT' THEN 'request_submitted'
    WHEN NEW.status='approved' THEN 'request_approved' ELSE 'request_rejected' END;
  INSERT INTO public.portal_delivery_key_registration_events(agency_id,request_id,actor_id,event_type,request_version)
    VALUES(NEW.agency_id,NEW.request_id,actor_text::uuid,event_name,NEW.version);
  RETURN NEW;
END $$;
ALTER FUNCTION public.app_record_portal_delivery_key_registration_event() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_record_portal_delivery_key_registration_event() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_key_registration_event_insert
  AFTER INSERT ON public.portal_delivery_key_registration_requests
  FOR EACH ROW EXECUTE FUNCTION public.app_record_portal_delivery_key_registration_event();
CREATE TRIGGER portal_delivery_key_registration_event_decision
  AFTER UPDATE OF status ON public.portal_delivery_key_registration_requests
  FOR EACH ROW WHEN(OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.app_record_portal_delivery_key_registration_event();

CREATE FUNCTION public.app_request_portal_delivery_key_registration(
  p_agency_id uuid,p_key_id text,p_key_commitment bytea,p_request_id uuid
) RETURNS TABLE(request_id uuid,key_id text,status text,version integer,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; item public.portal_delivery_key_registration_requests%ROWTYPE;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_key_id IS NULL OR p_key_id !~ '^[A-Za-z0-9._-]{1,32}$'
    OR p_key_commitment IS NULL OR octet_length(p_key_commitment)<>32 OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'portal delivery key registration request is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  PERFORM 1 FROM public.agencies agency WHERE agency.id=p_agency_id AND agency.status='active' FOR SHARE;
  IF NOT FOUND OR actor_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.memberships membership WHERE membership.agency_id=p_agency_id
      AND membership.user_id=actor_id AND membership.role='agency_admin' AND membership.status='active'
  ) THEN RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':portal-key-registration',0));
  IF EXISTS(SELECT 1 FROM public.portal_delivery_encryption_key_versions key WHERE key.agency_id=p_agency_id)
    THEN RAISE EXCEPTION 'portal delivery key registration is only available before the first key' USING ERRCODE='23505'; END IF;
  INSERT INTO public.portal_delivery_key_registration_requests(agency_id,request_id,key_id,key_commitment,requested_by)
    VALUES(p_agency_id,p_request_id,p_key_id,p_key_commitment,actor_id) RETURNING * INTO item;
  RETURN QUERY SELECT item.request_id,item.key_id,item.status,item.version,item.requested_by,item.reviewed_by,item.created_at,item.decided_at;
END $$;

CREATE FUNCTION public.app_list_portal_delivery_key_registrations(p_agency_id uuid,p_limit integer,p_before timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL)
RETURNS TABLE(request_id uuid,key_id text,status text,version integer,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz,cursor_created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101 OR ((p_before IS NULL) IS DISTINCT FROM (p_before_id IS NULL)) THEN
    RAISE EXCEPTION 'portal delivery key registration list is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT item.request_id,item.key_id,item.status,item.version,item.requested_by,item.reviewed_by,item.created_at,item.decided_at,item.created_at
    FROM public.portal_delivery_key_registration_requests item WHERE item.agency_id=p_agency_id
      AND (p_before IS NULL OR (item.created_at,item.request_id)<(p_before,p_before_id))
    ORDER BY item.created_at DESC,item.request_id DESC LIMIT p_limit;
END $$;

CREATE FUNCTION public.app_get_portal_delivery_key_registration(p_agency_id uuid,p_request_id uuid)
RETURNS TABLE(request_id uuid,key_id text,status text,version integer,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency() OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'portal delivery key registration lookup is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT item.request_id,item.key_id,item.status,item.version,item.requested_by,item.reviewed_by,item.created_at,item.decided_at
    FROM public.portal_delivery_key_registration_requests item WHERE item.agency_id=p_agency_id AND item.request_id=p_request_id;
END $$;

CREATE FUNCTION public.app_decide_portal_delivery_key_registration(
  p_agency_id uuid,p_request_id uuid,p_expected_version integer,p_decision text,p_current_key_commitment bytea
) RETURNS TABLE(request_id uuid,key_id text,status text,version integer,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; item public.portal_delivery_key_registration_requests%ROWTYPE; next_status text;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1
    OR p_decision IS NULL OR p_decision NOT IN ('approve','reject') THEN
    RAISE EXCEPTION 'portal delivery key registration decision is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':portal-key-registration',0));
  SELECT request.* INTO item FROM public.portal_delivery_key_registration_requests request
    WHERE request.agency_id=p_agency_id AND request.request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal delivery key registration not found' USING ERRCODE='P0002'; END IF;
  IF item.version<>p_expected_version OR item.status<>'pending' THEN RAISE EXCEPTION 'portal delivery key registration changed' USING ERRCODE='40001'; END IF;
  IF item.requested_by=actor_id THEN RAISE EXCEPTION 'requester cannot review their own key registration' USING ERRCODE='42501'; END IF;
  IF p_decision='approve' THEN
    IF p_current_key_commitment IS NULL OR octet_length(p_current_key_commitment)<>32
      OR p_current_key_commitment IS DISTINCT FROM item.key_commitment THEN
      RAISE EXCEPTION 'configured key changed since request' USING ERRCODE='40001';
    END IF;
    IF EXISTS(SELECT 1 FROM public.portal_delivery_encryption_key_versions key WHERE key.agency_id=p_agency_id)
      THEN RAISE EXCEPTION 'portal delivery key registration is only available before the first key' USING ERRCODE='23505'; END IF;
    INSERT INTO public.portal_delivery_encryption_key_versions(agency_id,key_id,status)
      VALUES(p_agency_id,item.key_id,'active');
    next_status:='approved';
  ELSE next_status:='rejected'; END IF;
  RETURN QUERY UPDATE public.portal_delivery_key_registration_requests request
    SET status=next_status,version=request.version+1,reviewed_by=actor_id,decided_at=clock_timestamp()
    WHERE request.agency_id=p_agency_id AND request.request_id=p_request_id AND request.version=p_expected_version
    RETURNING request.request_id,request.key_id,request.status,request.version,request.requested_by,request.reviewed_by,request.created_at,request.decided_at;
END $$;

ALTER FUNCTION public.app_request_portal_delivery_key_registration(uuid,text,bytea,uuid) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_list_portal_delivery_key_registrations(uuid,integer,timestamptz,uuid) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_get_portal_delivery_key_registration(uuid,uuid) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_decide_portal_delivery_key_registration(uuid,uuid,integer,text,bytea) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_request_portal_delivery_key_registration(uuid,text,bytea,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_list_portal_delivery_key_registrations(uuid,integer,timestamptz,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_get_portal_delivery_key_registration(uuid,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_decide_portal_delivery_key_registration(uuid,uuid,integer,text,bytea) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_request_portal_delivery_key_registration(uuid,text,bytea,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_list_portal_delivery_key_registrations(uuid,integer,timestamptz,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_get_portal_delivery_key_registration(uuid,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_decide_portal_delivery_key_registration(uuid,uuid,integer,text,bytea) TO ocs_app;

COMMENT ON TABLE public.portal_delivery_key_registration_requests IS
  'Two-person bootstrap of the first tenant portal-delivery encryption key. Stores a SHA-256 commitment and metadata only; key bytes remain in the injected secret provider.';
COMMENT ON TABLE public.portal_delivery_key_registration_events IS
  'Append-only tenant registration request and independent decision ledger containing no key bytes or ciphertext.';
COMMENT ON FUNCTION public.app_decide_portal_delivery_key_registration(uuid,uuid,integer,text,bytea) IS
  'Only a distinct active tenant Admin may approve the first key, only while no tenant key exists, and only if the configured key commitment still matches.';

COMMIT;
