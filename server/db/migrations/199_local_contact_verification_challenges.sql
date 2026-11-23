BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_client_contact_transition') THEN
    CREATE ROLE ocs_client_contact_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;
ALTER ROLE ocs_client_contact_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_client_contact_transition;

CREATE TABLE client_contact_verification_challenges (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  client_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email','sms')),
  contact_fingerprint bytea NOT NULL CHECK (octet_length(contact_fingerprint)=32),
  fingerprint_key_id text NOT NULL CHECK (fingerprint_key_id ~ '^[A-Za-z0-9._-]{1,32}$'),
  code_digest bytea NOT NULL CHECK (octet_length(code_digest)=32),
  idempotency_digest bytea NOT NULL CHECK (octet_length(idempotency_digest)=32),
  status text NOT NULL CHECK (status IN ('pending','simulated','expired','locked','invalidated')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,idempotency_digest),
  FOREIGN KEY (agency_id,client_id) REFERENCES clients(agency_id,id),
  CHECK ((status='simulated')=(completed_at IS NOT NULL)),
  CHECK (status<>'pending' OR attempts<5),
  CHECK (expires_at>created_at AND expires_at<=created_at+interval '10 minutes')
);
CREATE INDEX client_contact_verification_pending_idx
  ON client_contact_verification_challenges(agency_id,client_id,channel,created_at DESC)
  WHERE status='pending';
ALTER TABLE client_contact_verification_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_contact_verification_challenges FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON client_contact_verification_challenges
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
REVOKE ALL ON client_contact_verification_challenges FROM PUBLIC,ocs_app,ocs_client_contact_transition;
GRANT SELECT (agency_id,id,client_id,channel,status,attempts,expires_at,completed_at,created_by)
  ON client_contact_verification_challenges TO ocs_app;
GRANT SELECT (agency_id,id,client_id,channel,contact_fingerprint,fingerprint_key_id,code_digest,status,attempts,expires_at,completed_at)
  ON client_contact_verification_challenges TO ocs_client_contact_transition;
GRANT INSERT (id,agency_id,client_id,channel,contact_fingerprint,fingerprint_key_id,code_digest,idempotency_digest,status,expires_at,created_by)
  ON client_contact_verification_challenges TO ocs_client_contact_transition;
GRANT UPDATE (status,attempts,completed_at) ON client_contact_verification_challenges TO ocs_client_contact_transition;

CREATE FUNCTION app_invalidate_contact_verification_challenges()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.client_contact_verification_challenges SET status='invalidated'
    WHERE agency_id=OLD.agency_id AND client_id=OLD.id AND channel='email' AND status='pending';
  END IF;
  IF NEW.phone IS DISTINCT FROM OLD.phone THEN
    UPDATE public.client_contact_verification_challenges SET status='invalidated'
    WHERE agency_id=OLD.agency_id AND client_id=OLD.id AND channel='sms' AND status='pending';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_invalidate_contact_verification_challenges() FROM PUBLIC;
CREATE TRIGGER clients_invalidate_contact_challenges
  AFTER UPDATE OF email,phone ON clients FOR EACH ROW EXECUTE FUNCTION app_invalidate_contact_verification_challenges();

GRANT SELECT (agency_id,id,email,phone,status,created_by) ON clients TO ocs_client_contact_transition;
GRANT UPDATE (email_verification_status,email_verified_at,email_verified_fingerprint,email_verification_key_id,
  phone_verification_status,phone_verified_at,phone_verified_fingerprint,phone_verification_key_id)
  ON clients TO ocs_client_contact_transition;
GRANT SELECT (agency_id,id,user_id,role,status) ON memberships TO ocs_client_contact_transition;
GRANT SELECT (agency_id,role,capabilities) ON agency_role_capabilities TO ocs_client_contact_transition;
GRANT SELECT (agency_id,role,client_scope) ON agency_access_policies TO ocs_client_contact_transition;
GRANT SELECT (agency_id,client_id,created_by,assignee_membership_id) ON claims TO ocs_client_contact_transition;
GRANT SELECT (agency_id,id,client_id,status) ON policyholders TO ocs_client_contact_transition;
GRANT INSERT (id,agency_id,policyholder_id,kind,channel,delivery_mode,status,idempotency_digest,created_by)
  ON portal_delivery_outbox TO ocs_client_contact_transition;
GRANT INSERT (id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  ON audit_events TO ocs_client_contact_transition;
GRANT EXECUTE ON FUNCTION app_current_agency() TO ocs_client_contact_transition;

CREATE FUNCTION app_create_local_contact_challenge(
  p_agency_id uuid,p_actor_id uuid,p_client_id uuid,p_challenge_id uuid,p_channel text,
  p_contact_fingerprint bytea,p_fingerprint_key_id text,p_code_digest bytea,p_idempotency_digest bytea,p_expires_at timestamptz
)
RETURNS TABLE(challenge_id uuid,delivery_intent_id uuid,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  client_row record;
  holder_id uuid;
  intent_id uuid := gen_random_uuid();
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_actor_id IS NULL OR current_setting('ocs.actor_id',true) IS DISTINCT FROM p_actor_id::text
    OR p_challenge_id IS NULL OR p_client_id IS NULL OR p_channel IS NULL OR p_channel NOT IN ('email','sms')
    OR p_contact_fingerprint IS NULL OR octet_length(p_contact_fingerprint)<>32
    OR p_code_digest IS NULL OR octet_length(p_code_digest)<>32
    OR p_idempotency_digest IS NULL OR octet_length(p_idempotency_digest)<>32
    OR p_fingerprint_key_id IS NULL OR p_fingerprint_key_id !~ '^[A-Za-z0-9._-]{1,32}$'
    OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp() OR p_expires_at>clock_timestamp()+interval '10 minutes' THEN
    RAISE EXCEPTION 'local contact challenge is not authorized or invalid' USING ERRCODE='42501';
  END IF;

  SELECT cl.id,cl.email,cl.phone,cl.status INTO client_row
  FROM public.clients cl WHERE cl.agency_id=p_agency_id AND cl.id=p_client_id FOR UPDATE;
  IF NOT FOUND OR client_row.status<>'active'
    OR (p_channel='email' AND client_row.email IS NULL)
    OR (p_channel='sms' AND client_row.phone IS NULL)
    OR NOT EXISTS (
      SELECT 1 FROM public.clients scoped_client
      JOIN public.memberships m ON m.agency_id=scoped_client.agency_id AND m.user_id=p_actor_id AND m.status='active'
      LEFT JOIN public.agency_role_capabilities rc ON rc.agency_id=m.agency_id AND rc.role=m.role
      LEFT JOIN public.agency_access_policies ap ON ap.agency_id=m.agency_id AND ap.role=m.role
      WHERE scoped_client.agency_id=p_agency_id AND scoped_client.id=p_client_id
        AND (m.role='agency_admin' OR ('clients.write'=ANY(rc.capabilities) AND (
          ap.client_scope='agency_wide' OR scoped_client.created_by=p_actor_id OR EXISTS (
            SELECT 1 FROM public.claims c WHERE c.agency_id=scoped_client.agency_id AND c.client_id=scoped_client.id
              AND (c.created_by=p_actor_id OR c.assignee_membership_id=m.id)
          )
        )))
    ) THEN
    RAISE EXCEPTION 'local contact challenge is not authorized or client unavailable' USING ERRCODE='42501';
  END IF;

  SELECT ph.id INTO holder_id FROM public.policyholders ph
  WHERE ph.agency_id=p_agency_id AND ph.client_id=p_client_id AND ph.status='active'
  ORDER BY ph.id LIMIT 1;
  IF holder_id IS NULL THEN RAISE EXCEPTION 'active portal identity unavailable' USING ERRCODE='23503'; END IF;

  UPDATE public.client_contact_verification_challenges c SET status='invalidated'
  WHERE c.agency_id=p_agency_id AND c.client_id=p_client_id AND c.channel=p_channel AND c.status='pending';
  INSERT INTO public.client_contact_verification_challenges
    (id,agency_id,client_id,channel,contact_fingerprint,fingerprint_key_id,code_digest,idempotency_digest,status,expires_at,created_by)
  VALUES(p_challenge_id,p_agency_id,p_client_id,p_channel,p_contact_fingerprint,p_fingerprint_key_id,p_code_digest,p_idempotency_digest,'pending',p_expires_at,p_actor_id);
  INSERT INTO public.portal_delivery_outbox
    (id,agency_id,policyholder_id,kind,channel,delivery_mode,status,idempotency_digest,created_by)
  VALUES(intent_id,p_agency_id,holder_id,'portal_step_up',p_channel,'local_capture','simulated',p_idempotency_digest,p_actor_id);
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),p_agency_id,p_actor_id,'client.contact_challenge.created','client_contact_verification_challenge',p_challenge_id,
    'success',jsonb_build_object('channel',p_channel,'mode','simulated','externalServices',false),gen_random_uuid()::text);
  RETURN QUERY SELECT p_challenge_id,intent_id,p_expires_at;
END $$;

CREATE FUNCTION app_complete_local_contact_challenge(
  p_agency_id uuid,p_actor_id uuid,p_client_id uuid,p_challenge_id uuid,p_code_digest bytea
)
RETURNS TABLE(outcome text,channel text,completed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  challenge_row record;
  completed_time timestamptz;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_actor_id IS NULL OR current_setting('ocs.actor_id',true) IS DISTINCT FROM p_actor_id::text
    OR p_code_digest IS NULL OR octet_length(p_code_digest)<>32 THEN
    RAISE EXCEPTION 'local contact challenge is not authorized' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.clients cl
  JOIN public.memberships m ON m.agency_id=cl.agency_id AND m.user_id=p_actor_id AND m.status='active'
  LEFT JOIN public.agency_role_capabilities rc ON rc.agency_id=m.agency_id AND rc.role=m.role
  LEFT JOIN public.agency_access_policies ap ON ap.agency_id=m.agency_id AND ap.role=m.role
  WHERE cl.agency_id=p_agency_id AND cl.id=p_client_id AND cl.status='active'
    AND (m.role='agency_admin' OR ('clients.write'=ANY(rc.capabilities) AND (
      ap.client_scope='agency_wide' OR cl.created_by=p_actor_id OR EXISTS (
        SELECT 1 FROM public.claims c WHERE c.agency_id=cl.agency_id AND c.client_id=cl.id
          AND (c.created_by=p_actor_id OR c.assignee_membership_id=m.id)
      )
    ))) FOR UPDATE OF cl;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'local contact challenge is not authorized or client unavailable' USING ERRCODE='42501';
  END IF;
  SELECT c.channel,c.contact_fingerprint,c.fingerprint_key_id,c.code_digest,c.status,c.attempts,c.expires_at,c.completed_at
  INTO challenge_row FROM public.client_contact_verification_challenges c
  WHERE c.agency_id=p_agency_id AND c.client_id=p_client_id AND c.id=p_challenge_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'unavailable'::text,NULL::text,NULL::timestamptz; RETURN; END IF;
  IF challenge_row.status<>'pending' THEN RETURN QUERY SELECT challenge_row.status,NULL::text,challenge_row.completed_at; RETURN; END IF;
  IF challenge_row.expires_at<=clock_timestamp() THEN
    UPDATE public.client_contact_verification_challenges SET status='expired' WHERE agency_id=p_agency_id AND id=p_challenge_id;
    RETURN QUERY SELECT 'expired'::text,NULL::text,NULL::timestamptz; RETURN;
  END IF;
  IF p_code_digest<>challenge_row.code_digest THEN
    UPDATE public.client_contact_verification_challenges SET attempts=attempts+1,
      status=CASE WHEN attempts+1>=5 THEN 'locked' ELSE 'pending' END
    WHERE agency_id=p_agency_id AND id=p_challenge_id;
    RETURN QUERY SELECT CASE WHEN challenge_row.attempts+1>=5 THEN 'locked' ELSE 'pending' END::text,challenge_row.channel,NULL::timestamptz;
    RETURN;
  END IF;
  IF (challenge_row.channel='email' AND NOT EXISTS (
        SELECT 1 FROM public.clients cl WHERE cl.agency_id=p_agency_id AND cl.id=p_client_id AND cl.email IS NOT NULL))
    OR (challenge_row.channel='sms' AND NOT EXISTS (
        SELECT 1 FROM public.clients cl WHERE cl.agency_id=p_agency_id AND cl.id=p_client_id AND cl.phone IS NOT NULL)) THEN
    UPDATE public.client_contact_verification_challenges SET status='invalidated' WHERE agency_id=p_agency_id AND id=p_challenge_id;
    RETURN QUERY SELECT 'invalidated'::text,NULL::text,NULL::timestamptz; RETURN;
  END IF;
  completed_time:=clock_timestamp();
  IF challenge_row.channel='email' THEN
    UPDATE public.clients SET email_verification_status='simulated',email_verified_at=completed_time,
      email_verified_fingerprint=challenge_row.contact_fingerprint,email_verification_key_id=challenge_row.fingerprint_key_id
    WHERE agency_id=p_agency_id AND id=p_client_id;
  ELSE
    UPDATE public.clients SET phone_verification_status='simulated',phone_verified_at=completed_time,
      phone_verified_fingerprint=challenge_row.contact_fingerprint,phone_verification_key_id=challenge_row.fingerprint_key_id
    WHERE agency_id=p_agency_id AND id=p_client_id;
  END IF;
  UPDATE public.client_contact_verification_challenges SET status='simulated',completed_at=completed_time
    WHERE agency_id=p_agency_id AND id=p_challenge_id;
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),p_agency_id,p_actor_id,'client.contact_challenge.completed','client_contact_verification_challenge',p_challenge_id,
    'success',jsonb_build_object('channel',challenge_row.channel,'status','simulated','externalServices',false),gen_random_uuid()::text);
  RETURN QUERY SELECT 'simulated'::text,challenge_row.channel,completed_time;
END $$;

ALTER FUNCTION app_create_local_contact_challenge(uuid,uuid,uuid,uuid,text,bytea,text,bytea,bytea,timestamptz) OWNER TO ocs_client_contact_transition;
ALTER FUNCTION app_complete_local_contact_challenge(uuid,uuid,uuid,uuid,bytea) OWNER TO ocs_client_contact_transition;
REVOKE ALL ON FUNCTION app_create_local_contact_challenge(uuid,uuid,uuid,uuid,text,bytea,text,bytea,bytea,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_complete_local_contact_challenge(uuid,uuid,uuid,uuid,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_create_local_contact_challenge(uuid,uuid,uuid,uuid,text,bytea,text,bytea,bytea,timestamptz) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_complete_local_contact_challenge(uuid,uuid,uuid,uuid,bytea) TO ocs_app;
COMMENT ON TABLE client_contact_verification_challenges IS
  'Tenant-scoped one-time local-capture challenges. Stores only keyed contact fingerprints and keyed code digests; never stores a destination or plaintext code. Successful demo verification can only set simulated.';

ALTER TABLE agency_retention_policy_drafts DROP CONSTRAINT agency_retention_policy_drafts_data_class_check;
ALTER TABLE agency_retention_policy_drafts ADD CONSTRAINT agency_retention_policy_drafts_data_class_check
  CHECK (data_class IN (
    'idempotency_snapshot','claim_export','claim_export_job','policy_extraction_job','policy_extraction_draft',
    'claim_document_extraction_draft','document_metadata','document_blob','document_template_provenance','import_staging',
    'import_source_map','approval_record','portal_request','claim_note','finance_annotation','automation_preview_run',
    'custom_field_backfill','calendar_event','support_ticket','mitigation_request','client_record','policyholder_record',
    'property_record','policy_record','claim_record','task_record','task_checklist_record','mortgage_record',
    'portal_identity_binding','mitigation_identity_binding','mitigation_share_record','auth_principal','auth_identity_binding',
    'agency_record','auth_session','worker_identity','platform_operator','platform_operator_event','support_access_grant',
    'support_access_grant_event','support_access_grant_idempotency','audit_event','staff_session','portal_session',
    'stepup_challenge','portal_delivery_outbox','client_contact_verification_challenge','oidc_login_transaction',
    'rate_limit_window','relationship_history','configuration_history','adjuster_license_record','agency_configuration',
    'agency_membership','claim_relationship_record','claim_workflow','communication_match','finance_source_mirror',
    'mitigation_partner_record','retention_policy_draft'
  ));

COMMIT;
