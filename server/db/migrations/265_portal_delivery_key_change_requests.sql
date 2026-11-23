BEGIN;

CREATE TABLE portal_delivery_key_change_requests (
  agency_id uuid NOT NULL,
  request_id uuid NOT NULL DEFAULT gen_random_uuid(),
  key_id text NOT NULL,
  action text NOT NULL CHECK(action IN ('deactivate','retire')),
  expected_key_status text NOT NULL CHECK(expected_key_status IN ('active','decrypt_only')),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  requested_by uuid NOT NULL,
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_at timestamptz,
  PRIMARY KEY(agency_id,request_id),
  FOREIGN KEY(agency_id,key_id) REFERENCES portal_delivery_encryption_key_versions(agency_id,key_id) ON DELETE RESTRICT,
  CHECK((action='deactivate' AND expected_key_status='active') OR (action='retire' AND expected_key_status='decrypt_only')),
  CHECK((status='pending' AND reviewed_by IS NULL AND decided_at IS NULL)
    OR (status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND decided_at IS NOT NULL AND reviewed_by<>requested_by))
);
CREATE UNIQUE INDEX portal_delivery_one_pending_key_change
  ON portal_delivery_key_change_requests(agency_id,key_id) WHERE status='pending';
CREATE INDEX portal_delivery_key_change_page
  ON portal_delivery_key_change_requests(agency_id,created_at DESC,request_id DESC);

ALTER TABLE portal_delivery_key_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_delivery_key_change_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_delivery_key_change_requests
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON portal_delivery_key_change_requests FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT(agency_id,request_id,key_id,action,expected_key_status,status,version,requested_by,reviewed_by,created_at,updated_at,decided_at),
  INSERT(agency_id,request_id,key_id,action,expected_key_status,status,version,requested_by),
  UPDATE(status,version,reviewed_by,updated_at,decided_at)
  ON portal_delivery_key_change_requests TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,user_id,role,status) ON memberships TO ocs_portal_delivery_transition;

CREATE TABLE portal_delivery_key_change_events (
  agency_id uuid NOT NULL,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK(event_type IN ('request_submitted','request_approved','request_rejected')),
  request_version integer NOT NULL CHECK(request_version>0),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,event_id),
  FOREIGN KEY(agency_id,request_id) REFERENCES portal_delivery_key_change_requests(agency_id,request_id) ON DELETE RESTRICT
);
ALTER TABLE portal_delivery_key_change_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_delivery_key_change_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_delivery_key_change_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON portal_delivery_key_change_events FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT INSERT(agency_id,request_id,actor_id,event_type,request_version) ON portal_delivery_key_change_events TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reject_portal_delivery_key_change_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') OR (TG_OP='INSERT' AND pg_trigger_depth()<2) THEN
    RAISE EXCEPTION 'portal delivery key change events are append-only' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_delivery_key_change_event_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_key_change_events_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON public.portal_delivery_key_change_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_delivery_key_change_event_mutation();

CREATE FUNCTION public.app_record_portal_delivery_key_change_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_text text; event_name text;
BEGIN
  actor_text:=current_setting('ocs.actor_id',true);
  IF current_user<>'ocs_portal_delivery_transition' OR NEW.agency_id IS DISTINCT FROM app_current_agency()
    OR actor_text IS NULL OR actor_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'portal delivery key change actor is not authorized' USING ERRCODE='42501';
  END IF;
  event_name:=CASE WHEN TG_OP='INSERT' THEN 'request_submitted'
    WHEN NEW.status='approved' THEN 'request_approved' ELSE 'request_rejected' END;
  INSERT INTO public.portal_delivery_key_change_events(agency_id,request_id,actor_id,event_type,request_version)
    VALUES(NEW.agency_id,NEW.request_id,actor_text::uuid,event_name,NEW.version);
  RETURN NEW;
END $$;
ALTER FUNCTION public.app_record_portal_delivery_key_change_event() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_record_portal_delivery_key_change_event() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_key_change_event_insert
  AFTER INSERT ON public.portal_delivery_key_change_requests
  FOR EACH ROW EXECUTE FUNCTION public.app_record_portal_delivery_key_change_event();
CREATE TRIGGER portal_delivery_key_change_event_decision
  AFTER UPDATE OF status ON public.portal_delivery_key_change_requests
  FOR EACH ROW WHEN(OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.app_record_portal_delivery_key_change_event();

CREATE FUNCTION public.app_request_portal_delivery_key_change(p_agency_id uuid,p_key_id text,p_action text,p_request_id uuid)
RETURNS TABLE(request_id uuid,key_id text,action text,expected_key_status text,status text,version integer,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; authorized_actor uuid; key_status text; expected_status text;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_request_id IS NULL OR p_key_id IS NULL OR p_key_id !~ '^[A-Za-z0-9._-]{1,32}$'
    OR p_action IS NULL
    OR p_action NOT IN ('deactivate','retire') THEN
    RAISE EXCEPTION 'portal delivery key change request is not authorized' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL THEN RAISE EXCEPTION 'portal delivery key change actor is required' USING ERRCODE='42501'; END IF;
  SELECT membership.user_id INTO authorized_actor FROM public.memberships membership
    JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501'; END IF;
  SELECT key.status INTO key_status FROM public.portal_delivery_encryption_key_versions key
    WHERE key.agency_id=p_agency_id AND key.key_id=p_key_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal delivery key not found' USING ERRCODE='P0002'; END IF;
  expected_status:=CASE p_action WHEN 'deactivate' THEN 'active' ELSE 'decrypt_only' END;
  IF key_status<>expected_status THEN RAISE EXCEPTION 'portal delivery key status changed' USING ERRCODE='40001'; END IF;
  RETURN QUERY INSERT INTO public.portal_delivery_key_change_requests(agency_id,request_id,key_id,action,expected_key_status,requested_by)
    VALUES(p_agency_id,p_request_id,p_key_id,p_action,expected_status,actor_id)
    RETURNING portal_delivery_key_change_requests.request_id,portal_delivery_key_change_requests.key_id,
      portal_delivery_key_change_requests.action,portal_delivery_key_change_requests.expected_key_status,
      portal_delivery_key_change_requests.status,portal_delivery_key_change_requests.version,
      portal_delivery_key_change_requests.requested_by,portal_delivery_key_change_requests.reviewed_by,
      portal_delivery_key_change_requests.created_at,portal_delivery_key_change_requests.decided_at;
END $$;

CREATE FUNCTION public.app_list_portal_delivery_key_changes(p_agency_id uuid,p_limit integer,p_before timestamptz,p_before_id uuid)
RETURNS TABLE(request_id uuid,key_id text,action text,expected_key_status text,status text,version integer,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz,cursor_created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; authorized_actor uuid;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_limit IS NULL OR p_limit<1 OR p_limit>101 THEN
    RAISE EXCEPTION 'portal delivery key change list is not authorized' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  SELECT membership.user_id INTO authorized_actor FROM public.memberships membership
    JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT request.request_id,request.key_id,request.action,request.expected_key_status,request.status,
    request.version,request.requested_by,request.reviewed_by,request.created_at,request.decided_at,request.created_at
    FROM public.portal_delivery_key_change_requests request
    WHERE request.agency_id=p_agency_id AND (p_before IS NULL OR (request.created_at,request.request_id)<(p_before,p_before_id))
    ORDER BY request.created_at DESC,request.request_id DESC LIMIT p_limit;
END $$;

CREATE FUNCTION public.app_decide_portal_delivery_key_change(p_agency_id uuid,p_request_id uuid,p_expected_version integer,p_decision text)
RETURNS TABLE(request_id uuid,key_id text,action text,expected_key_status text,status text,version integer,requested_by uuid,reviewed_by uuid,created_at timestamptz,decided_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; authorized_actor uuid; item public.portal_delivery_key_change_requests%ROWTYPE; key_status text; next_status text;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1
    OR p_decision IS NULL OR p_decision NOT IN ('approve','reject') THEN
    RAISE EXCEPTION 'portal delivery key change decision is not authorized' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL THEN RAISE EXCEPTION 'portal delivery key reviewer is required' USING ERRCODE='42501'; END IF;
  SELECT membership.user_id INTO authorized_actor FROM public.memberships membership
    JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501'; END IF;
  SELECT request.* INTO item FROM public.portal_delivery_key_change_requests request
    WHERE request.agency_id=p_agency_id AND request.request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal delivery key change not found' USING ERRCODE='P0002'; END IF;
  IF item.version<>p_expected_version OR item.status<>'pending' THEN RAISE EXCEPTION 'portal delivery key change version changed' USING ERRCODE='40001'; END IF;
  IF item.requested_by=actor_id THEN RAISE EXCEPTION 'requester cannot review their own key change' USING ERRCODE='42501'; END IF;
  IF p_decision='approve' THEN
    SELECT key.status INTO key_status FROM public.portal_delivery_encryption_key_versions key
      WHERE key.agency_id=p_agency_id AND key.key_id=item.key_id FOR UPDATE;
    IF key_status IS DISTINCT FROM item.expected_key_status THEN RAISE EXCEPTION 'portal delivery key status changed' USING ERRCODE='40001'; END IF;
    IF item.action='deactivate' THEN
      UPDATE public.portal_delivery_encryption_key_versions key SET status='decrypt_only',updated_at=clock_timestamp()
        WHERE key.agency_id=p_agency_id AND key.key_id=item.key_id AND key.status='active';
    ELSE
      PERFORM public.app_retire_portal_delivery_encryption_key(p_agency_id,item.key_id);
    END IF;
  END IF;
  next_status:=CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END;
  RETURN QUERY UPDATE public.portal_delivery_key_change_requests request
    SET status=next_status,version=request.version+1,reviewed_by=actor_id,updated_at=clock_timestamp(),decided_at=clock_timestamp()
    WHERE request.agency_id=p_agency_id AND request.request_id=p_request_id AND request.version=p_expected_version
    RETURNING request.request_id,request.key_id,request.action,request.expected_key_status,request.status,
      request.version,request.requested_by,request.reviewed_by,request.created_at,request.decided_at;
END $$;

ALTER FUNCTION public.app_request_portal_delivery_key_change(uuid,text,text,uuid) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_list_portal_delivery_key_changes(uuid,integer,timestamptz,uuid) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_decide_portal_delivery_key_change(uuid,uuid,integer,text) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_request_portal_delivery_key_change(uuid,text,text,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_list_portal_delivery_key_changes(uuid,integer,timestamptz,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_decide_portal_delivery_key_change(uuid,uuid,integer,text) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_request_portal_delivery_key_change(uuid,text,text,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_list_portal_delivery_key_changes(uuid,integer,timestamptz,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_decide_portal_delivery_key_change(uuid,uuid,integer,text) TO ocs_app;

COMMENT ON TABLE public.portal_delivery_key_change_requests IS
  'Tenant-scoped pending human proposals for deactivating or retiring portal delivery key IDs. A distinct agency actor must decide; no secret material is stored.';
COMMENT ON TABLE public.portal_delivery_key_change_events IS
  'Append-only request and decision metadata. Events record actor, request ID, transition and version only.';

COMMIT;
