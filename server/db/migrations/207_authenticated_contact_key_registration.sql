BEGIN;

ALTER TABLE contact_challenge_key_registry_events
  DROP CONSTRAINT contact_challenge_key_registry_events_event_type_check;
ALTER TABLE contact_challenge_key_registry_events
  ADD CONSTRAINT contact_challenge_key_registry_events_event_type_check
  CHECK (event_type IN ('key_registered','key_id_reuse_rejected'));

CREATE FUNCTION app_register_contact_challenge_keyring(
  p_session_hash bytea,
  p_key_ids text[],
  p_commitments bytea[],
  p_reason_code text
)
RETURNS TABLE(outcome text,key_ids text[])
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  actor_id uuid;
  existing_commitment bytea;
  inserted_key_id text;
  entry_index integer;
  entry_count integer;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN
    RETURN QUERY SELECT 'forbidden'::text,ARRAY[]::text[];
    RETURN;
  END IF;

  entry_count:=coalesce(cardinality(p_key_ids),0);
  IF entry_count<1 OR entry_count>8 OR cardinality(p_commitments)<>entry_count
    OR NOT public.app_text_array_is_unique(p_key_ids)
    OR p_reason_code IS NULL OR p_reason_code NOT IN ('initial_setup','planned_rotation','recovery_restore') THEN
    RETURN QUERY SELECT 'invalid'::text,ARRAY[]::text[];
    RETURN;
  END IF;
  FOR entry_index IN 1..entry_count LOOP
    IF p_key_ids[entry_index] IS NULL OR p_key_ids[entry_index] !~ '^[A-Za-z0-9._-]{1,32}$'
      OR p_commitments[entry_index] IS NULL OR octet_length(p_commitments[entry_index])<>32 THEN
      RETURN QUERY SELECT 'invalid'::text,ARRAY[]::text[];
      RETURN;
    END IF;
  END LOOP;

  PERFORM pg_advisory_xact_lock(205,1);
  FOR entry_index IN 1..entry_count LOOP
    SELECT registry.key_commitment INTO existing_commitment
    FROM public.contact_challenge_key_registry registry
    WHERE registry.key_id=p_key_ids[entry_index]
    FOR SHARE;
    IF FOUND AND existing_commitment IS DISTINCT FROM p_commitments[entry_index] THEN
      INSERT INTO public.contact_challenge_key_registry_events(key_id,event_type,operator_id,reason_code,provider_kind)
      VALUES(p_key_ids[entry_index],'key_id_reuse_rejected',actor_id,p_reason_code,'local-environment');
      RETURN QUERY SELECT 'key_id_reused'::text,p_key_ids;
      RETURN;
    END IF;
  END LOOP;

  FOR entry_index IN 1..entry_count LOOP
    INSERT INTO public.contact_challenge_key_registry(key_id,key_commitment)
    VALUES(p_key_ids[entry_index],p_commitments[entry_index])
    ON CONFLICT(key_id) DO NOTHING
    RETURNING key_id INTO inserted_key_id;
    IF FOUND THEN
      INSERT INTO public.contact_challenge_key_registry_events(key_id,event_type,operator_id,reason_code,provider_kind)
      VALUES(inserted_key_id,'key_registered',actor_id,p_reason_code,'local-environment');
    END IF;
  END LOOP;
  RETURN QUERY SELECT 'registered'::text,p_key_ids;
END
$$;

REVOKE ALL ON FUNCTION app_register_contact_challenge_keyring(bytea,text[],bytea[],text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_register_contact_challenge_keyring(bytea,text[],bytea[],text) TO ocs_app;

COMMENT ON FUNCTION app_register_contact_challenge_keyring(bytea,text[],bytea[],text) IS
  'Registers only key commitments for the active authenticated platform operator with platform.operators.manage; audit actor comes from the verified staff session, never caller-supplied identity.';

COMMIT;
