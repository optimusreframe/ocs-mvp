BEGIN;

CREATE TABLE platform_operator_events (
  event_id uuid PRIMARY KEY,
  actor_principal_id uuid NOT NULL REFERENCES auth_principals(id),
  subject_principal_id uuid NOT NULL REFERENCES auth_principals(id),
  event_type text NOT NULL CHECK (event_type IN ('operator.created','operator.updated')),
  prior_status text CHECK (prior_status IS NULL OR prior_status IN ('active','suspended','revoked')),
  next_status text NOT NULL CHECK (next_status IN ('active','suspended','revoked')),
  prior_capabilities text[] NOT NULL DEFAULT ARRAY[]::text[],
  next_capabilities text[] NOT NULL CHECK (cardinality(next_capabilities) <= 4),
  prior_version integer,
  next_version integer NOT NULL CHECK (next_version > 0),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (public.app_text_array_is_unique(prior_capabilities)),
  CHECK (public.app_text_array_is_unique(next_capabilities))
);

CREATE FUNCTION reject_platform_operator_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'platform operator audit events are immutable' USING ERRCODE='55000';
END
$$;

CREATE TRIGGER platform_operator_events_immutable
BEFORE UPDATE OR DELETE ON platform_operator_events
FOR EACH ROW EXECUTE FUNCTION reject_platform_operator_event_mutation();

REVOKE ALL ON TABLE platform_operator_events FROM PUBLIC, ocs_app;
REVOKE ALL ON FUNCTION reject_platform_operator_event_mutation() FROM PUBLIC;

CREATE FUNCTION app_lock_platform_operator(p_session_hash bytea,p_capability text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog,public
AS $$
DECLARE actor_id uuid;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash)<>32
    OR p_capability IS NULL OR p_capability NOT IN (
      'platform.support_access.request','platform.agencies.manage',
      'platform.billing.manage','platform.operators.manage'
    ) THEN
    RETURN NULL;
  END IF;
  SELECT operator.principal_id INTO actor_id
  FROM public.auth_sessions AS session
  JOIN public.auth_identity_bindings AS binding
    ON binding.issuer=session.issuer AND binding.subject=session.subject
      AND binding.principal_id=session.principal_id AND binding.status='active'
  JOIN public.auth_principals AS principal
    ON principal.id=session.principal_id AND principal.status='active'
  JOIN public.platform_operators AS operator
    ON operator.principal_id=session.principal_id AND operator.status='active'
  WHERE session.session_hash=p_session_hash AND session.purpose='staff'
    AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
    AND p_capability=ANY(operator.capabilities)
  FOR SHARE OF session,binding,principal,operator;
  RETURN actor_id;
END
$$;

CREATE FUNCTION app_create_platform_operator(
  p_session_hash bytea,p_subject_principal_id uuid,p_capabilities text[],p_event_id uuid
)
RETURNS TABLE(outcome text,principal_id uuid,status text,capabilities text[],version integer,updated_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog,public
AS $$
DECLARE actor_id uuid; target_id uuid; inserted_id uuid; inserted_status text; inserted_caps text[]; inserted_version integer; inserted_at timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(9173162,1);
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  IF p_subject_principal_id IS NULL OR p_event_id IS NULL OR p_capabilities IS NULL
    OR cardinality(p_capabilities)>4 OR NOT public.app_text_array_is_unique(p_capabilities)
    OR NOT (p_capabilities <@ ARRAY[
      'platform.support_access.request','platform.agencies.manage',
      'platform.billing.manage','platform.operators.manage'
    ]::text[]) THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  SELECT principal.id INTO target_id
  FROM public.auth_principals AS principal
  JOIN public.auth_identity_bindings AS binding ON binding.principal_id=principal.id AND binding.status='active'
  WHERE principal.id=p_subject_principal_id AND principal.status='active'
  ORDER BY binding.issuer,binding.subject LIMIT 1
  FOR SHARE OF principal,binding;
  IF target_id IS NULL THEN
    RETURN QUERY SELECT 'identity_unavailable'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  INSERT INTO public.platform_operators(principal_id,status,capabilities,version,updated_at)
    VALUES(target_id,'active',p_capabilities,1,clock_timestamp())
    ON CONFLICT ON CONSTRAINT platform_operators_pkey DO NOTHING
    RETURNING platform_operators.principal_id,platform_operators.status,platform_operators.capabilities,platform_operators.version,platform_operators.updated_at
    INTO inserted_id,inserted_status,inserted_caps,inserted_version,inserted_at;
  IF inserted_id IS NULL THEN
    RETURN QUERY SELECT 'exists'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  INSERT INTO public.platform_operator_events(event_id,actor_principal_id,subject_principal_id,event_type,prior_status,next_status,prior_capabilities,next_capabilities,prior_version,next_version)
    VALUES(p_event_id,actor_id,target_id,'operator.created',NULL,inserted_status,ARRAY[]::text[],inserted_caps,NULL,inserted_version);
  RETURN QUERY SELECT 'created'::text,inserted_id,inserted_status,inserted_caps,inserted_version,inserted_at;
END
$$;

CREATE FUNCTION app_update_platform_operator(
  p_session_hash bytea,p_subject_principal_id uuid,p_expected_version integer,
  p_status text,p_capabilities text[],p_event_id uuid
)
RETURNS TABLE(outcome text,principal_id uuid,status text,capabilities text[],version integer,updated_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog,public
AS $$
DECLARE actor_id uuid; current_row public.platform_operators%ROWTYPE; updated_row public.platform_operators%ROWTYPE; other_manager boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(9173162,1);
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  IF p_subject_principal_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL
    OR p_status IS NULL OR p_status NOT IN ('active','suspended','revoked')
    OR p_capabilities IS NULL OR cardinality(p_capabilities)>4 OR NOT public.app_text_array_is_unique(p_capabilities)
    OR NOT (p_capabilities <@ ARRAY[
      'platform.support_access.request','platform.agencies.manage',
      'platform.billing.manage','platform.operators.manage'
    ]::text[]) THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  SELECT operator.* INTO current_row FROM public.platform_operators AS operator
    WHERE operator.principal_id=p_subject_principal_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  IF current_row.version<>p_expected_version THEN
    RETURN QUERY SELECT 'stale'::text,current_row.principal_id,current_row.status,current_row.capabilities,current_row.version,current_row.updated_at; RETURN;
  END IF;
  IF p_status='active' AND NOT EXISTS(
    SELECT 1 FROM public.auth_principals AS principal
    JOIN public.auth_identity_bindings AS binding ON binding.principal_id=principal.id AND binding.status='active'
    WHERE principal.id=p_subject_principal_id AND principal.status='active'
  ) THEN
    RETURN QUERY SELECT 'identity_unavailable'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  IF current_row.status='active' AND 'platform.operators.manage'=ANY(current_row.capabilities)
    AND (p_status<>'active' OR NOT ('platform.operators.manage'=ANY(p_capabilities))) THEN
    SELECT EXISTS(SELECT 1 FROM public.platform_operators AS other
      JOIN public.auth_principals AS principal ON principal.id=other.principal_id AND principal.status='active'
      WHERE other.principal_id<>p_subject_principal_id AND other.status='active'
        AND 'platform.operators.manage'=ANY(other.capabilities)
        AND EXISTS(SELECT 1 FROM public.auth_identity_bindings AS binding
          WHERE binding.principal_id=other.principal_id AND binding.status='active')) INTO other_manager;
    IF NOT other_manager THEN
      RETURN QUERY SELECT 'last_manager'::text,current_row.principal_id,current_row.status,current_row.capabilities,current_row.version,current_row.updated_at; RETURN;
    END IF;
  END IF;
  UPDATE public.platform_operators AS operator
    SET status=p_status,capabilities=p_capabilities,version=operator.version+1,updated_at=clock_timestamp()
    WHERE operator.principal_id=p_subject_principal_id
    RETURNING operator.* INTO updated_row;
  INSERT INTO public.platform_operator_events(event_id,actor_principal_id,subject_principal_id,event_type,prior_status,next_status,prior_capabilities,next_capabilities,prior_version,next_version)
    VALUES(p_event_id,actor_id,p_subject_principal_id,'operator.updated',current_row.status,updated_row.status,current_row.capabilities,updated_row.capabilities,current_row.version,updated_row.version);
  RETURN QUERY SELECT 'updated'::text,updated_row.principal_id,updated_row.status,updated_row.capabilities,updated_row.version,updated_row.updated_at;
END
$$;

CREATE FUNCTION app_list_platform_operators(p_session_hash bytea)
RETURNS TABLE(principal_id uuid,status text,capabilities text[],version integer,updated_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog,public
AS $$
DECLARE actor_id uuid;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT operator.principal_id,operator.status,operator.capabilities,operator.version,operator.updated_at
    FROM public.platform_operators AS operator ORDER BY operator.principal_id LIMIT 1000;
END
$$;

REVOKE ALL ON FUNCTION app_lock_platform_operator(bytea,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_create_platform_operator(bytea,uuid,text[],uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_update_platform_operator(bytea,uuid,integer,text,text[],uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_list_platform_operators(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_lock_platform_operator(bytea,text) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_create_platform_operator(bytea,uuid,text[],uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_update_platform_operator(bytea,uuid,integer,text,text[],uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_list_platform_operators(bytea) TO ocs_app;

COMMIT;
