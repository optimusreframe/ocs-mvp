BEGIN;

CREATE TABLE agency_support_access_policy_history (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  enabled boolean NOT NULL,
  max_duration_ms bigint NOT NULL CHECK (max_duration_ms BETWEEN 60000 AND 3600000),
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,version)
);
ALTER TABLE agency_support_access_policy_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_support_access_policy_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_support_access_policy_history
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON agency_support_access_policy_history TO ocs_app;

INSERT INTO agency_support_access_policy_history(agency_id,version,enabled,max_duration_ms,changed_by,changed_at)
SELECT agency_id,version,enabled,max_duration_ms,updated_by,updated_at FROM agency_support_access_policies;

CREATE FUNCTION app_capture_support_access_policy_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.version<OLD.version OR ((NEW.enabled IS DISTINCT FROM OLD.enabled OR NEW.max_duration_ms IS DISTINCT FROM OLD.max_duration_ms) AND NEW.version<=OLD.version) THEN
      RAISE EXCEPTION 'support access policy changes require a new version' USING ERRCODE='23514';
    END IF;
    IF NEW.version=OLD.version THEN RETURN NEW; END IF;
  END IF;
  INSERT INTO public.agency_support_access_policy_history(agency_id,version,enabled,max_duration_ms,changed_by,changed_at)
  VALUES(NEW.agency_id,NEW.version,NEW.enabled,NEW.max_duration_ms,NEW.updated_by,NEW.updated_at);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_support_access_policy_history() FROM PUBLIC;
CREATE TRIGGER agency_support_access_policy_history_insert AFTER INSERT ON agency_support_access_policies
  FOR EACH ROW EXECUTE FUNCTION app_capture_support_access_policy_history();
CREATE TRIGGER agency_support_access_policy_history_update AFTER UPDATE OF enabled,max_duration_ms,version ON agency_support_access_policies
  FOR EACH ROW EXECUTE FUNCTION app_capture_support_access_policy_history();

CREATE FUNCTION reject_agency_support_access_policy_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'support access policy history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION reject_agency_support_access_policy_history_mutation() FROM PUBLIC;
CREATE TRIGGER agency_support_access_policy_history_immutable BEFORE UPDATE OR DELETE
  ON agency_support_access_policy_history FOR EACH ROW EXECUTE FUNCTION reject_agency_support_access_policy_history_mutation();

CREATE FUNCTION app_restore_support_access_policy(p_agency_id uuid,p_history_version integer,p_expected_version integer)
RETURNS TABLE(outcome text,enabled boolean,max_duration_ms bigint,version integer,updated_at timestamptz,restored_from_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; snapshot public.agency_support_access_policy_history%ROWTYPE; current_row public.agency_support_access_policies%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_history_version<1 OR p_expected_version<1
    OR p_agency_id IS DISTINCT FROM nullif(current_setting('ocs.agency_id',true),'')::uuid OR actor_id IS NULL THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::boolean,NULL::bigint,NULL::integer,NULL::timestamptz,NULL::integer; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships AS membership JOIN public.agencies AS agency ON agency.id=membership.agency_id
    JOIN public.auth_principals AS principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::boolean,NULL::bigint,NULL::integer,NULL::timestamptz,NULL::integer; RETURN;
  END IF;
  SELECT history.* INTO snapshot FROM public.agency_support_access_policy_history AS history
    WHERE history.agency_id=p_agency_id AND history.version=p_history_version;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::boolean,NULL::bigint,NULL::integer,NULL::timestamptz,NULL::integer; RETURN; END IF;
  SELECT policy.* INTO current_row FROM public.agency_support_access_policies AS policy WHERE policy.agency_id=p_agency_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::boolean,NULL::bigint,NULL::integer,NULL::timestamptz,NULL::integer; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN
    RETURN QUERY SELECT 'stale'::text,NULL::boolean,NULL::bigint,current_row.version,NULL::timestamptz,NULL::integer; RETURN;
  END IF;
  IF current_row.enabled IS DISTINCT FROM snapshot.enabled OR current_row.max_duration_ms IS DISTINCT FROM snapshot.max_duration_ms THEN
    UPDATE public.agency_support_access_policies AS policy SET enabled=snapshot.enabled,max_duration_ms=snapshot.max_duration_ms,
      version=policy.version+1,updated_by=actor_id,updated_at=clock_timestamp()
      WHERE policy.agency_id=p_agency_id AND policy.version=p_expected_version RETURNING policy.* INTO current_row;
    IF NOT FOUND THEN RETURN QUERY SELECT 'stale'::text,NULL::boolean,NULL::bigint,NULL::integer,NULL::timestamptz,NULL::integer; RETURN; END IF;
  END IF;
  RETURN QUERY SELECT 'restored'::text,current_row.enabled,current_row.max_duration_ms,current_row.version,current_row.updated_at,p_history_version;
END $$;
REVOKE ALL ON FUNCTION app_restore_support_access_policy(uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_restore_support_access_policy(uuid,integer,integer) TO ocs_app;

COMMIT;
