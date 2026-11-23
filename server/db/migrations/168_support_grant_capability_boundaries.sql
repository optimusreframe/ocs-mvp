BEGIN;

-- claim.update has no JIT-authorized mutation sink. Keep legacy rows readable,
-- but reject new requests/approvals for that unused capability. Activity and
-- document access are additive scopes and always depend on claim.read.
CREATE FUNCTION enforce_support_access_grant_capability_boundaries()
RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  requested_changed boolean;
  approved_changed boolean;
BEGIN
  IF TG_OP='INSERT' THEN
    requested_changed:=true;
    approved_changed:=NEW.approved_capabilities IS NOT NULL;
  ELSE
    requested_changed:=NEW.requested_capabilities IS DISTINCT FROM OLD.requested_capabilities;
    approved_changed:=NEW.approved_capabilities IS DISTINCT FROM OLD.approved_capabilities;
  END IF;

  IF requested_changed THEN
    IF 'claim.update'=ANY(NEW.requested_capabilities) THEN
      RAISE EXCEPTION 'claim.update has no supported JIT sink' USING ERRCODE='23514', CONSTRAINT='support_access_requested_capabilities_supported';
    END IF;
    IF NEW.requested_capabilities && ARRAY['claim.activity.read','claim.documents.read']::text[]
      AND NOT NEW.requested_capabilities @> ARRAY['claim.read']::text[] THEN
      RAISE EXCEPTION 'claim.read is required for activity or document access' USING ERRCODE='23514', CONSTRAINT='support_access_requested_capabilities_require_claim_read';
    END IF;
  END IF;

  IF approved_changed AND NEW.approved_capabilities IS NOT NULL THEN
    IF 'claim.update'=ANY(NEW.approved_capabilities) THEN
      RAISE EXCEPTION 'claim.update has no supported JIT sink' USING ERRCODE='23514', CONSTRAINT='support_access_approved_capabilities_supported';
    END IF;
    IF NEW.approved_capabilities && ARRAY['claim.activity.read','claim.documents.read']::text[]
      AND NOT NEW.approved_capabilities @> ARRAY['claim.read']::text[] THEN
      RAISE EXCEPTION 'claim.read is required for activity or document access' USING ERRCODE='23514', CONSTRAINT='support_access_approved_capabilities_require_claim_read';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION enforce_support_access_grant_capability_boundaries() FROM PUBLIC;
CREATE TRIGGER support_access_grant_capability_boundaries
BEFORE INSERT OR UPDATE OF requested_capabilities,approved_capabilities ON support_access_grants
FOR EACH ROW EXECUTE FUNCTION enforce_support_access_grant_capability_boundaries();

COMMIT;
