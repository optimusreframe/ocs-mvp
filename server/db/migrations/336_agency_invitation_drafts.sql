BEGIN;

-- Replace the SQL check constraint by name after extending its reviewed event
-- registry; the original constraint stores a function OID and would otherwise
-- keep calling the renamed pre-extension validator.

-- Invitation drafts record Admin intent only. They cannot grant a membership,
-- contain an acceptance token, or contact an identity/email provider.
CREATE TABLE public.agency_invitation_drafts (
  agency_id uuid NOT NULL REFERENCES public.agencies(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  target_email text NOT NULL CHECK (target_email=lower(btrim(target_email)) AND length(target_email) BETWEEN 6 AND 254
    AND target_email ~ '^[^[:space:]@]+@[^[:space:]@]+$'),
  invited_role text NOT NULL CHECK (invited_role IN ('agency_admin','adjuster','assistant','accounting')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','cancelled')),
  expires_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  PRIMARY KEY (agency_id,id),
  CHECK ((status='draft' AND cancelled_at IS NULL AND cancelled_by IS NULL)
      OR (status='cancelled' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL)),
  CHECK (expires_at > created_at),
  FOREIGN KEY (agency_id,created_by) REFERENCES memberships(agency_id,user_id),
  FOREIGN KEY (agency_id,updated_by) REFERENCES memberships(agency_id,user_id),
  FOREIGN KEY (agency_id,cancelled_by) REFERENCES memberships(agency_id,user_id)
);

ALTER TABLE public.agency_invitation_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agency_invitation_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.agency_invitation_drafts
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON public.agency_invitation_drafts TO ocs_app;
REVOKE DELETE,TRUNCATE,REFERENCES,TRIGGER ON public.agency_invitation_drafts FROM PUBLIC,ocs_app;

CREATE INDEX agency_invitation_drafts_agency_created_idx
  ON public.agency_invitation_drafts(agency_id,created_at DESC,id DESC);
CREATE INDEX agency_invitation_drafts_pending_email_idx
  ON public.agency_invitation_drafts(agency_id,target_email,expires_at)
  WHERE status='draft';

CREATE FUNCTION public.guard_agency_invitation_draft_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE actor uuid;
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'invitation draft history is retained' USING ERRCODE='55000';
  END IF;
  actor:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor IS NULL OR NEW.agency_id IS DISTINCT FROM app_current_agency()
    OR NOT EXISTS(
      SELECT 1 FROM public.memberships member JOIN public.agencies agency ON agency.id=member.agency_id
      WHERE member.agency_id=NEW.agency_id AND member.user_id=actor
        AND member.role='agency_admin' AND member.status='active' AND agency.status='active'
    ) THEN
    RAISE EXCEPTION 'active tenant administrator is required for invitation drafts' USING ERRCODE='42501';
  END IF;

  IF TG_OP='INSERT' THEN
    IF NEW.status<>'draft' OR NEW.version<>1 OR NEW.created_by<>actor OR NEW.updated_by<>actor
      OR NEW.cancelled_at IS NOT NULL OR NEW.cancelled_by IS NOT NULL THEN
      RAISE EXCEPTION 'new invitation drafts must start as unsent version one' USING ERRCODE='23514';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':invitation:'||NEW.target_email,0));
    IF EXISTS(SELECT 1 FROM public.agency_invitation_drafts draft
      WHERE draft.agency_id=NEW.agency_id AND draft.target_email=NEW.target_email
        AND draft.status='draft' AND draft.expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'an unexpired invitation draft already exists' USING ERRCODE='23505';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status<>'draft' OR NEW.agency_id<>OLD.agency_id OR NEW.id<>OLD.id
    OR NEW.created_by<>OLD.created_by OR NEW.created_at<>OLD.created_at
    OR NEW.version<>OLD.version+1 OR NEW.updated_by<>actor
    OR (NEW.status='draft' AND (NEW.cancelled_at IS NOT NULL OR NEW.cancelled_by IS NOT NULL))
    OR (NEW.status='cancelled' AND (NEW.cancelled_at IS NULL OR NEW.cancelled_by<>actor)) THEN
    RAISE EXCEPTION 'invitation draft update is invalid or terminal' USING ERRCODE='23514';
  END IF;
  IF NEW.target_email<>OLD.target_email THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':invitation:'||NEW.target_email,0));
    IF EXISTS(SELECT 1 FROM public.agency_invitation_drafts draft
      WHERE draft.agency_id=NEW.agency_id AND draft.id<>NEW.id AND draft.target_email=NEW.target_email
        AND draft.status='draft' AND draft.expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'an unexpired invitation draft already exists' USING ERRCODE='23505';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_agency_invitation_draft_mutation() FROM PUBLIC;
CREATE TRIGGER agency_invitation_draft_mutation_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.agency_invitation_drafts
  FOR EACH ROW EXECUTE FUNCTION public.guard_agency_invitation_draft_mutation();

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_invitation_drafts;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT p_event_type=ANY(ARRAY[
    'agency.invitation_draft.created','agency.invitation_draft.updated','agency.invitation_draft.cancelled'
  ]::text[]) OR public.ocs_audit_event_type_is_reviewed_before_invitation_drafts(p_event_type)
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed_before_invitation_drafts(text) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_invitation_drafts;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE keys text[];
BEGIN
  IF p_event_type NOT IN ('agency.invitation_draft.created','agency.invitation_draft.updated','agency.invitation_draft.cancelled') THEN
    RETURN public.ocs_audit_changes_are_safe_before_invitation_drafts(p_event_type,p_changes);
  END IF;
  IF jsonb_typeof(p_changes)<>'object' OR NOT public.ocs_audit_json_value_is_safe(p_event_type,p_changes,0) THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(key ORDER BY key),ARRAY[]::text[]) INTO keys FROM jsonb_object_keys(p_changes) AS item(key);
  IF p_event_type='agency.invitation_draft.created' THEN
    RETURN keys=ARRAY['expiresAt','role','status']::text[]
      AND p_changes->>'status'='draft'
      AND p_changes->>'role'=ANY(ARRAY['agency_admin','adjuster','assistant','accounting']::text[])
      AND jsonb_typeof(p_changes->'expiresAt')='string';
  ELSIF p_event_type='agency.invitation_draft.updated' THEN
    RETURN keys=ARRAY['expiresAtChanged','fromRole','recipientChanged','toRole']::text[]
      AND jsonb_typeof(p_changes->'recipientChanged')='boolean'
      AND jsonb_typeof(p_changes->'expiresAtChanged')='boolean'
      AND p_changes->>'fromRole'=ANY(ARRAY['agency_admin','adjuster','assistant','accounting']::text[])
      AND p_changes->>'toRole'=ANY(ARRAY['agency_admin','adjuster','assistant','accounting']::text[]);
  END IF;
  RETURN keys=ARRAY['fromStatus','toStatus']::text[] AND p_changes->>'fromStatus'='draft' AND p_changes->>'toStatus'='cancelled';
END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe_before_invitation_drafts(text,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.ocs_guard_audit_event_changes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NOT public.ocs_audit_changes_are_safe(NEW.event_type,NEW.changes) THEN
    RAISE EXCEPTION 'Audit changes contain a prohibited content field.'
      USING ERRCODE='23514', CONSTRAINT='audit_events_changes_guard';
  END IF;
  RETURN NEW;
END $$;

COMMIT;
