BEGIN;

CREATE TABLE agency_adjuster_license_history (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL,
  license_id uuid NOT NULL,
  version integer NOT NULL CHECK (version>0),
  region char(2) NOT NULL CHECK (region ~ '^[A-Z]{2}$'),
  valid_from date NOT NULL,
  expires_at date NOT NULL CHECK (expires_at>=valid_from),
  status text NOT NULL CHECK (status IN ('active','suspended','expired','revoked')),
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,license_id,version),
  FOREIGN KEY (agency_id,membership_id) REFERENCES memberships(agency_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (agency_id,license_id) REFERENCES adjuster_licenses(agency_id,id) ON DELETE CASCADE
);
ALTER TABLE agency_adjuster_license_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_adjuster_license_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_adjuster_license_history
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON agency_adjuster_license_history TO ocs_app;

INSERT INTO agency_adjuster_license_history(agency_id,membership_id,license_id,version,region,valid_from,expires_at,status,changed_by,changed_at)
SELECT agency_id,membership_id,id,version,region,valid_from,expires_at,status,updated_by,updated_at FROM adjuster_licenses;

CREATE FUNCTION app_capture_adjuster_license_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.version<OLD.version OR ((NEW.region,NEW.valid_from,NEW.expires_at,NEW.status) IS DISTINCT FROM (OLD.region,OLD.valid_from,OLD.expires_at,OLD.status) AND NEW.version<=OLD.version) THEN
      RAISE EXCEPTION 'adjuster license changes require a new version' USING ERRCODE='23514';
    END IF;
    IF NEW.version=OLD.version THEN RETURN NEW; END IF;
  END IF;
  INSERT INTO public.agency_adjuster_license_history(agency_id,membership_id,license_id,version,region,valid_from,expires_at,status,changed_by,changed_at)
  VALUES(NEW.agency_id,NEW.membership_id,NEW.id,NEW.version,NEW.region,NEW.valid_from,NEW.expires_at,NEW.status,NEW.updated_by,NEW.updated_at);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_adjuster_license_history() FROM PUBLIC;
CREATE TRIGGER adjuster_license_history_insert AFTER INSERT ON adjuster_licenses
  FOR EACH ROW EXECUTE FUNCTION app_capture_adjuster_license_history();
CREATE TRIGGER adjuster_license_history_update AFTER UPDATE OF region,valid_from,expires_at,status,version ON adjuster_licenses
  FOR EACH ROW EXECUTE FUNCTION app_capture_adjuster_license_history();

CREATE FUNCTION reject_agency_adjuster_license_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'adjuster license history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION reject_agency_adjuster_license_history_mutation() FROM PUBLIC;
CREATE TRIGGER agency_adjuster_license_history_immutable BEFORE UPDATE OR DELETE ON agency_adjuster_license_history
  FOR EACH ROW EXECUTE FUNCTION reject_agency_adjuster_license_history_mutation();

CREATE FUNCTION app_restore_adjuster_license(p_agency_id uuid,p_membership_id uuid,p_license_id uuid,p_history_version integer,p_expected_version integer)
RETURNS TABLE(outcome text,id uuid,membership_id uuid,region text,valid_from date,expires_at date,status text,version integer,updated_at timestamptz,updated_by uuid,restored_from_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; snapshot public.agency_adjuster_license_history%ROWTYPE; current_row public.adjuster_licenses%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_membership_id IS NULL OR p_license_id IS NULL OR p_history_version<1 OR p_expected_version<1
    OR p_agency_id IS DISTINCT FROM nullif(current_setting('ocs.agency_id',true),'')::uuid OR actor_id IS NULL THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::uuid,NULL::uuid,NULL::text,NULL::date,NULL::date,NULL::text,NULL::integer,NULL::timestamptz,NULL::uuid,NULL::integer; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships m JOIN public.agencies a ON a.id=m.agency_id JOIN public.auth_principals p ON p.id=m.user_id
    WHERE m.agency_id=p_agency_id AND m.user_id=actor_id AND m.role='agency_admin' AND m.status='active' AND a.status='active' AND p.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::uuid,NULL::uuid,NULL::text,NULL::date,NULL::date,NULL::text,NULL::integer,NULL::timestamptz,NULL::uuid,NULL::integer; RETURN;
  END IF;
  SELECT h.* INTO snapshot FROM public.agency_adjuster_license_history h
    WHERE h.agency_id=p_agency_id AND h.membership_id=p_membership_id AND h.license_id=p_license_id AND h.version=p_history_version;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::uuid,NULL::uuid,NULL::text,NULL::date,NULL::date,NULL::text,NULL::integer,NULL::timestamptz,NULL::uuid,NULL::integer; RETURN; END IF;
  SELECT l.* INTO current_row FROM public.adjuster_licenses l
    WHERE l.agency_id=p_agency_id AND l.membership_id=p_membership_id AND l.id=p_license_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::uuid,NULL::uuid,NULL::text,NULL::date,NULL::date,NULL::text,NULL::integer,NULL::timestamptz,NULL::uuid,NULL::integer; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN
    RETURN QUERY SELECT 'stale'::text,current_row.id,current_row.membership_id,current_row.region::text,current_row.valid_from,current_row.expires_at,current_row.status,current_row.version,current_row.updated_at,current_row.updated_by,NULL::integer; RETURN;
  END IF;
  IF current_row.status='revoked' OR snapshot.status='revoked' THEN
    RETURN QUERY SELECT 'terminal'::text,current_row.id,current_row.membership_id,current_row.region::text,current_row.valid_from,current_row.expires_at,current_row.status,current_row.version,current_row.updated_at,current_row.updated_by,NULL::integer; RETURN;
  END IF;
  IF snapshot.status='active' AND NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.agency_id=p_agency_id AND m.id=p_membership_id AND m.role='adjuster' AND m.status='active') THEN
    RETURN QUERY SELECT 'membership_inactive'::text,current_row.id,current_row.membership_id,current_row.region::text,current_row.valid_from,current_row.expires_at,current_row.status,current_row.version,current_row.updated_at,current_row.updated_by,NULL::integer; RETURN;
  END IF;
  IF snapshot.status='active' AND EXISTS(SELECT 1 FROM public.adjuster_licenses other WHERE other.agency_id=p_agency_id AND other.membership_id=p_membership_id AND other.id<>p_license_id AND other.region=snapshot.region AND other.status='active' AND other.valid_from<=snapshot.expires_at AND other.expires_at>=snapshot.valid_from) THEN
    RETURN QUERY SELECT 'overlap'::text,current_row.id,current_row.membership_id,current_row.region::text,current_row.valid_from,current_row.expires_at,current_row.status,current_row.version,current_row.updated_at,current_row.updated_by,NULL::integer; RETURN;
  END IF;
  IF (current_row.region,current_row.valid_from,current_row.expires_at,current_row.status) IS DISTINCT FROM (snapshot.region,snapshot.valid_from,snapshot.expires_at,snapshot.status) THEN
    UPDATE public.adjuster_licenses l SET region=snapshot.region,valid_from=snapshot.valid_from,expires_at=snapshot.expires_at,status=snapshot.status,
      version=l.version+1,updated_at=clock_timestamp(),updated_by=actor_id
      WHERE l.agency_id=p_agency_id AND l.membership_id=p_membership_id AND l.id=p_license_id AND l.version=p_expected_version
      RETURNING l.* INTO current_row;
    IF NOT FOUND THEN RETURN QUERY SELECT 'stale'::text,NULL::uuid,NULL::uuid,NULL::text,NULL::date,NULL::date,NULL::text,NULL::integer,NULL::timestamptz,NULL::uuid,NULL::integer; RETURN; END IF;
  END IF;
  RETURN QUERY SELECT 'restored'::text,current_row.id,current_row.membership_id,current_row.region::text,current_row.valid_from,current_row.expires_at,current_row.status,current_row.version,current_row.updated_at,current_row.updated_by,p_history_version;
END $$;
REVOKE ALL ON FUNCTION app_restore_adjuster_license(uuid,uuid,uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_restore_adjuster_license(uuid,uuid,uuid,integer,integer) TO ocs_app;

COMMIT;
