BEGIN;

ALTER TABLE agency_email_attachment_policies
  ADD COLUMN allowed_extensions text[] NOT NULL DEFAULT ARRAY['.pdf','.jpg','.jpeg','.png']::text[];
ALTER TABLE agency_email_attachment_policy_history
  ADD COLUMN allowed_extensions text[] NOT NULL DEFAULT ARRAY['.pdf','.jpg','.jpeg','.png']::text[];

UPDATE agency_email_attachment_policies
SET allowed_extensions=ARRAY(
  SELECT extension
  FROM unnest(allowed_media_types) AS media_type(type)
  CROSS JOIN LATERAL unnest(CASE media_type.type
    WHEN 'application/pdf' THEN ARRAY['.pdf']::text[]
    WHEN 'image/jpeg' THEN ARRAY['.jpg','.jpeg']::text[]
    WHEN 'image/png' THEN ARRAY['.png']::text[]
    ELSE ARRAY[]::text[] END) AS supported(extension)
  ORDER BY extension
);
UPDATE agency_email_attachment_policy_history
SET allowed_extensions=ARRAY(
  SELECT extension
  FROM unnest(allowed_media_types) AS media_type(type)
  CROSS JOIN LATERAL unnest(CASE media_type.type
    WHEN 'application/pdf' THEN ARRAY['.pdf']::text[]
    WHEN 'image/jpeg' THEN ARRAY['.jpg','.jpeg']::text[]
    WHEN 'image/png' THEN ARRAY['.png']::text[]
    ELSE ARRAY[]::text[] END) AS supported(extension)
  ORDER BY extension
);

ALTER TABLE agency_email_attachment_policies
  ADD CONSTRAINT agency_email_attachment_policy_extensions_safe CHECK (
    cardinality(allowed_extensions) BETWEEN 1 AND 4
    AND allowed_extensions <@ ARRAY['.pdf','.jpg','.jpeg','.png']::text[]
    AND array_position(allowed_extensions,NULL) IS NULL
    AND allowed_extensions <@ (
      CASE WHEN 'application/pdf'=ANY(allowed_media_types) THEN ARRAY['.pdf']::text[] ELSE ARRAY[]::text[] END
      || CASE WHEN 'image/jpeg'=ANY(allowed_media_types) THEN ARRAY['.jpg','.jpeg']::text[] ELSE ARRAY[]::text[] END
      || CASE WHEN 'image/png'=ANY(allowed_media_types) THEN ARRAY['.png']::text[] ELSE ARRAY[]::text[] END
    )
  );
ALTER TABLE agency_email_attachment_policy_history
  ADD CONSTRAINT agency_email_attachment_policy_history_extensions_safe CHECK (
    cardinality(allowed_extensions) BETWEEN 1 AND 4
    AND allowed_extensions <@ ARRAY['.pdf','.jpg','.jpeg','.png']::text[]
    AND array_position(allowed_extensions,NULL) IS NULL
    AND allowed_extensions <@ (
      CASE WHEN 'application/pdf'=ANY(allowed_media_types) THEN ARRAY['.pdf']::text[] ELSE ARRAY[]::text[] END
      || CASE WHEN 'image/jpeg'=ANY(allowed_media_types) THEN ARRAY['.jpg','.jpeg']::text[] ELSE ARRAY[]::text[] END
      || CASE WHEN 'image/png'=ANY(allowed_media_types) THEN ARRAY['.png']::text[] ELSE ARRAY[]::text[] END
    )
  );

CREATE OR REPLACE FUNCTION app_capture_email_attachment_policy_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.agency_email_attachment_policy_history(agency_id,version,enabled,allowed_media_types,allowed_extensions,max_attachment_bytes,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.enabled,NEW.allowed_media_types,NEW.allowed_extensions,NEW.max_attachment_bytes,NEW.updated_by,NEW.updated_at);
  ELSIF OLD.enabled IS DISTINCT FROM NEW.enabled
    OR OLD.allowed_media_types IS DISTINCT FROM NEW.allowed_media_types
    OR OLD.allowed_extensions IS DISTINCT FROM NEW.allowed_extensions
    OR OLD.max_attachment_bytes IS DISTINCT FROM NEW.max_attachment_bytes THEN
    INSERT INTO public.agency_email_attachment_policy_history(agency_id,version,enabled,allowed_media_types,allowed_extensions,max_attachment_bytes,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.enabled,NEW.allowed_media_types,NEW.allowed_extensions,NEW.max_attachment_bytes,NEW.updated_by,NEW.updated_at);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_email_attachment_policy_history() FROM PUBLIC;
DROP TRIGGER agency_email_attachment_policy_history_update ON agency_email_attachment_policies;
CREATE TRIGGER agency_email_attachment_policy_history_update
AFTER UPDATE OF enabled,allowed_media_types,allowed_extensions,max_attachment_bytes ON agency_email_attachment_policies FOR EACH ROW EXECUTE FUNCTION app_capture_email_attachment_policy_history();

CREATE OR REPLACE FUNCTION ocs_audit_configuration_custom_field_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN (
    'agency.time_zone.updated','agency.welcome_template.updated','agency.email_attachment_policy.updated','agency.ai_policy.updated',
    'agency.custom_field.created','agency.custom_field.updated','agency.custom_field.archived',
    'agency.custom_field.backfill.created','agency.custom_field.backfill.submitted','agency.custom_field.backfill.rejected',
    'agency.custom_field.backfill.applied','agency.custom_field.backfill.cancelled',
    'client.custom_fields.backfilled','claim.custom_fields.backfilled'
  ) THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'agency.time_zone.updated' THEN RETURN actual_keys=ARRAY['from','to']::text[];
    WHEN 'agency.welcome_template.updated' THEN RETURN actual_keys=ARRAY['version']::text[];
    WHEN 'agency.email_attachment_policy.updated' THEN RETURN actual_keys=ARRAY['allowedExtensions','allowedMediaTypes','enabled','maxAttachmentBytes']::text[];
    WHEN 'agency.ai_policy.updated' THEN RETURN actual_keys=ARRAY['changedFields','executionEnabled','providerConnected']::text[];
    WHEN 'agency.custom_field.created' THEN RETURN actual_keys=ARRAY['entityType','fieldType']::text[];
    WHEN 'agency.custom_field.updated','agency.custom_field.archived' THEN
      RETURN actual_keys IN (ARRAY['changedFields','entityType']::text[],ARRAY['backfillId','changedFields']::text[],ARRAY['backfillId','changedFields','entityType']::text[]);
    WHEN 'agency.custom_field.backfill.created' THEN RETURN actual_keys=ARRAY['entityType','fieldId','itemCount','setRequired']::text[];
    WHEN 'agency.custom_field.backfill.submitted' THEN RETURN actual_keys=ARRAY['status']::text[];
    WHEN 'agency.custom_field.backfill.rejected' THEN RETURN actual_keys=ARRAY['itemCount']::text[];
    WHEN 'agency.custom_field.backfill.applied' THEN RETURN actual_keys=ARRAY['itemCount','setRequired']::text[];
    WHEN 'agency.custom_field.backfill.cancelled' THEN RETURN actual_keys=ARRAY['previousStatus']::text[];
    WHEN 'client.custom_fields.backfilled','claim.custom_fields.backfilled' THEN RETURN actual_keys=ARRAY['backfillId','fieldId']::text[];
    ELSE RETURN false;
  END CASE;
END $$;

ALTER FUNCTION ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_email_attachment_extensions;
CREATE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='agency.email_attachment_policy.updated' THEN
      jsonb_typeof(p_changes)='object'
      AND public.ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
      AND public.ocs_audit_event_type_is_reviewed(p_event_type)
      AND public.ocs_audit_event_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_claim_transition_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_approval_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_document_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_access_policy_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_configuration_custom_field_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_workflow_automation_template_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_core_entity_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_import_finance_portal_communications_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_claim_note_dynamic_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_portal_integrity_failure_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_support_ticket_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_claim_export_job_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_adjuster_license_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_source_values_are_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_changes_are_safe_before_email_attachment_extensions(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe_before_email_attachment_extensions(text,jsonb) FROM PUBLIC;

COMMIT;
