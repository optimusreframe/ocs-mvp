BEGIN;

CREATE TABLE portal_delivery_encryption_key_versions (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  key_id text NOT NULL CHECK(key_id ~ '^[A-Za-z0-9._-]{1,32}$'),
  status text NOT NULL CHECK(status IN ('active','decrypt_only','retired')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,key_id)
);
-- Existing ciphertext is decrypt-only until a separately approved key lifecycle
-- operation registers its active key. Never infer which configured key is active.
INSERT INTO portal_delivery_encryption_key_versions(agency_id,key_id,status)
SELECT DISTINCT agency_id,encryption_key_id,'decrypt_only'
FROM portal_delivery_outbox
WHERE encryption_key_id IS NOT NULL AND encrypted_payload IS NOT NULL
ON CONFLICT(agency_id,key_id) DO NOTHING;

CREATE UNIQUE INDEX portal_delivery_one_active_key_per_agency
  ON portal_delivery_encryption_key_versions(agency_id) WHERE status='active';
ALTER TABLE portal_delivery_encryption_key_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_delivery_encryption_key_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_delivery_encryption_key_versions
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON portal_delivery_encryption_key_versions FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT(agency_id,key_id,status) ON portal_delivery_encryption_key_versions TO ocs_portal_delivery_transition;
GRANT INSERT(agency_id,key_id,status),UPDATE(status,updated_at) ON portal_delivery_encryption_key_versions TO ocs_portal_delivery_transition;

ALTER TABLE portal_delivery_outbox
  ADD CONSTRAINT portal_delivery_outbox_encryption_key_version_fk
  FOREIGN KEY(agency_id,encryption_key_id)
  REFERENCES portal_delivery_encryption_key_versions(agency_id,key_id)
  ON DELETE RESTRICT;

CREATE FUNCTION public.app_guard_portal_delivery_key_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE key_status text;
BEGIN
  IF NEW.delivery_mode='provider' AND NEW.encrypted_payload IS NOT NULL THEN
    SELECT version.status INTO key_status
    FROM public.portal_delivery_encryption_key_versions version
    WHERE version.agency_id=NEW.agency_id AND version.key_id=NEW.encryption_key_id
    FOR SHARE;
    IF key_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'portal delivery encryption key is not active for new ciphertext' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.app_guard_portal_delivery_key_reference() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_guard_portal_delivery_key_reference() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_active_key_required_insert
  BEFORE INSERT ON public.portal_delivery_outbox
  FOR EACH ROW EXECUTE FUNCTION public.app_guard_portal_delivery_key_reference();
CREATE TRIGGER portal_delivery_active_key_required_update
  BEFORE UPDATE OF agency_id,encryption_key_id,encrypted_payload,delivery_mode ON public.portal_delivery_outbox
  FOR EACH ROW EXECUTE FUNCTION public.app_guard_portal_delivery_key_reference();

CREATE FUNCTION public.app_guard_portal_delivery_key_version_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE retained_count bigint;
BEGIN
  IF TG_OP='DELETE' OR NEW.agency_id IS DISTINCT FROM OLD.agency_id OR NEW.key_id IS DISTINCT FROM OLD.key_id THEN
    RAISE EXCEPTION 'portal delivery key version identity is permanent' USING ERRCODE='55000';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT ((OLD.status='active' AND NEW.status='decrypt_only')
      OR (OLD.status='decrypt_only' AND NEW.status='retired')) THEN
      RAISE EXCEPTION 'portal delivery key lifecycle transition is not monotonic' USING ERRCODE='55000';
    END IF;
    IF OLD.status='decrypt_only' AND NEW.status='retired' THEN
      SELECT count(*) INTO retained_count
      FROM public.portal_delivery_outbox outbox
      WHERE outbox.agency_id=OLD.agency_id AND outbox.encryption_key_id=OLD.key_id
        AND outbox.encrypted_payload IS NOT NULL;
      IF retained_count<>0 THEN
        RAISE EXCEPTION 'portal delivery ciphertext still references the key' USING ERRCODE='55000';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.app_guard_portal_delivery_key_version_identity() FROM PUBLIC;
CREATE TRIGGER portal_delivery_key_version_identity_immutable
  BEFORE UPDATE OR DELETE ON public.portal_delivery_encryption_key_versions
  FOR EACH ROW EXECUTE FUNCTION public.app_guard_portal_delivery_key_version_identity();

CREATE FUNCTION public.app_retire_portal_delivery_encryption_key(p_agency_id uuid,p_key_id text)
RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE current_status text; retained_count bigint;
BEGIN
  IF current_user<>'ocs_portal_delivery_transition'
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_key_id IS NULL OR p_key_id !~ '^[A-Za-z0-9._-]{1,32}$'
    OR current_setting('ocs.actor_id',true) IS NULL
    OR current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'portal delivery key retirement is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT version.status INTO current_status
  FROM public.portal_delivery_encryption_key_versions version
  WHERE version.agency_id=p_agency_id AND version.key_id=p_key_id
  FOR UPDATE;
  IF NOT FOUND OR current_status<>'decrypt_only' THEN
    RAISE EXCEPTION 'portal delivery key is not eligible for retirement' USING ERRCODE='55000';
  END IF;

  SELECT count(*) INTO retained_count
  FROM public.portal_delivery_outbox outbox
  WHERE outbox.agency_id=p_agency_id AND outbox.encryption_key_id=p_key_id
    AND outbox.encrypted_payload IS NOT NULL;
  IF retained_count<>0 THEN
    RAISE EXCEPTION 'portal delivery ciphertext still references the key' USING ERRCODE='55000';
  END IF;

  UPDATE public.portal_delivery_encryption_key_versions
  SET status='retired',updated_at=clock_timestamp()
  WHERE agency_id=p_agency_id AND key_id=p_key_id AND status='decrypt_only';
  RETURN retained_count;
END $$;
ALTER FUNCTION public.app_retire_portal_delivery_encryption_key(uuid,text) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_retire_portal_delivery_encryption_key(uuid,text) FROM PUBLIC,ocs_app,ocs_portal_delivery_worker;
GRANT EXECUTE ON FUNCTION public.app_retire_portal_delivery_encryption_key(uuid,text) TO ocs_portal_delivery_transition;

COMMENT ON TABLE public.portal_delivery_encryption_key_versions IS
  'Tenant-scoped key IDs and lifecycle metadata only; key bytes remain outside PostgreSQL. Existing ciphertext is backfilled decrypt_only; provider ciphertext may reference only an active key.';
COMMENT ON FUNCTION public.app_guard_portal_delivery_key_reference() IS
  'Locks the tenant key version FOR SHARE while inserting or changing encrypted provider ciphertext, serializing writers with a future reviewed key transition.';
COMMENT ON FUNCTION public.app_retire_portal_delivery_encryption_key(uuid,text) IS
  'Retires only decrypt-only tenant key IDs with zero retained ciphertext, after taking an exclusive row lock that serializes with new ciphertext references; the row guard independently enforces monotonic status and zero retained usage.';

COMMIT;
