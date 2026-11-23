BEGIN;

CREATE OR REPLACE FUNCTION ocs_email_attachment_category_extensions_are_safe(p_categories jsonb,p_global_extensions text[])
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE category_keys text[];category_name text;extension_list jsonb;extensions text[];
BEGIN
  IF jsonb_typeof(p_categories)<>'object' OR p_global_extensions IS NULL THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(key ORDER BY key),ARRAY[]::text[]) INTO category_keys
    FROM jsonb_object_keys(p_categories) AS categories(key);
  IF category_keys<>ARRAY['correspondence','estimates','invoices','other','photos','policy_documents']::text[] THEN RETURN false; END IF;
  FOR category_name,extension_list IN SELECT key,value FROM jsonb_each(p_categories) LOOP
    IF jsonb_typeof(extension_list)<>'array' OR jsonb_array_length(extension_list)>4 THEN RETURN false; END IF;
    SELECT COALESCE(array_agg(value #>> '{}' ORDER BY ordinal),ARRAY[]::text[])
      INTO extensions FROM jsonb_array_elements(extension_list) WITH ORDINALITY AS values(value,ordinal);
    IF cardinality(extensions)<>cardinality(ARRAY(SELECT DISTINCT extension FROM unnest(extensions) AS items(extension))) THEN RETURN false; END IF;
    IF extensions && ARRAY['.exe','.zip','.svg','.html','.js']::text[] THEN RETURN false; END IF;
    IF NOT (extensions <@ p_global_extensions) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION ocs_email_attachment_category_extensions_are_safe(jsonb,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ocs_email_attachment_category_extensions_are_safe(jsonb,text[]) TO ocs_app;

ALTER TABLE agency_email_attachment_policies
  ADD COLUMN category_extensions jsonb NOT NULL DEFAULT '{"policy_documents":[".pdf"],"estimates":[".pdf"],"photos":[".jpg",".jpeg",".png"],"invoices":[".pdf",".jpg",".jpeg"],"correspondence":[".pdf"],"other":[".pdf"]}'::jsonb;
ALTER TABLE agency_email_attachment_policy_history
  ADD COLUMN category_extensions jsonb NOT NULL DEFAULT '{"policy_documents":[".pdf"],"estimates":[".pdf"],"photos":[".jpg",".jpeg",".png"],"invoices":[".pdf",".jpg",".jpeg"],"correspondence":[".pdf"],"other":[".pdf"]}'::jsonb;

UPDATE agency_email_attachment_policies SET category_extensions=jsonb_build_object(
  'policy_documents',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'estimates',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'photos',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.jpg','.jpeg','.png']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'invoices',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf','.jpg','.jpeg']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'correspondence',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'other',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions)))
);
UPDATE agency_email_attachment_policy_history SET category_extensions=jsonb_build_object(
  'policy_documents',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'estimates',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'photos',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.jpg','.jpeg','.png']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'invoices',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf','.jpg','.jpeg']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'correspondence',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions))),
  'other',to_jsonb(ARRAY(SELECT extension FROM unnest(ARRAY['.pdf']::text[]) AS item(extension) WHERE extension=ANY(allowed_extensions)))
);

ALTER TABLE agency_email_attachment_policies
  ADD CONSTRAINT agency_email_attachment_policy_category_extensions_safe CHECK (ocs_email_attachment_category_extensions_are_safe(category_extensions,allowed_extensions));
ALTER TABLE agency_email_attachment_policy_history
  ADD CONSTRAINT agency_email_attachment_policy_history_category_extensions_safe CHECK (ocs_email_attachment_category_extensions_are_safe(category_extensions,allowed_extensions));

CREATE OR REPLACE FUNCTION app_capture_email_attachment_policy_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.agency_email_attachment_policy_history(agency_id,version,enabled,allowed_media_types,allowed_extensions,category_extensions,max_attachment_bytes,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.enabled,NEW.allowed_media_types,NEW.allowed_extensions,NEW.category_extensions,NEW.max_attachment_bytes,NEW.updated_by,NEW.updated_at);
  ELSIF OLD.enabled IS DISTINCT FROM NEW.enabled
    OR OLD.allowed_media_types IS DISTINCT FROM NEW.allowed_media_types
    OR OLD.allowed_extensions IS DISTINCT FROM NEW.allowed_extensions
    OR OLD.category_extensions IS DISTINCT FROM NEW.category_extensions
    OR OLD.max_attachment_bytes IS DISTINCT FROM NEW.max_attachment_bytes THEN
    INSERT INTO public.agency_email_attachment_policy_history(agency_id,version,enabled,allowed_media_types,allowed_extensions,category_extensions,max_attachment_bytes,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.enabled,NEW.allowed_media_types,NEW.allowed_extensions,NEW.category_extensions,NEW.max_attachment_bytes,NEW.updated_by,NEW.updated_at);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_email_attachment_policy_history() FROM PUBLIC;
DROP TRIGGER agency_email_attachment_policy_history_update ON agency_email_attachment_policies;
CREATE TRIGGER agency_email_attachment_policy_history_update
AFTER UPDATE OF enabled,allowed_media_types,allowed_extensions,category_extensions,max_attachment_bytes ON agency_email_attachment_policies FOR EACH ROW EXECUTE FUNCTION app_capture_email_attachment_policy_history();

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
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[]) INTO actual_keys
    FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'agency.time_zone.updated' THEN RETURN actual_keys=ARRAY['from','to']::text[];
    WHEN 'agency.welcome_template.updated' THEN RETURN actual_keys=ARRAY['version']::text[];
    WHEN 'agency.email_attachment_policy.updated' THEN RETURN actual_keys=ARRAY['allowedExtensions','allowedMediaTypes','categoryCount','enabled','maxAttachmentBytes']::text[];
    WHEN 'agency.ai_policy.updated' THEN RETURN actual_keys=ARRAY['changedFields','executionEnabled','providerConnected']::text[];
    WHEN 'agency.custom_field.created' THEN RETURN actual_keys=ARRAY['entityType','fieldType']::text[];
    WHEN 'agency.custom_field.updated','agency.custom_field.archived' THEN RETURN actual_keys IN (ARRAY['changedFields','entityType']::text[],ARRAY['backfillId','changedFields']::text[],ARRAY['backfillId','changedFields','entityType']::text[]);
    WHEN 'agency.custom_field.backfill.created' THEN RETURN actual_keys=ARRAY['entityType','fieldId','itemCount','setRequired']::text[];
    WHEN 'agency.custom_field.backfill.submitted' THEN RETURN actual_keys=ARRAY['status']::text[];
    WHEN 'agency.custom_field.backfill.rejected' THEN RETURN actual_keys=ARRAY['itemCount']::text[];
    WHEN 'agency.custom_field.backfill.applied' THEN RETURN actual_keys=ARRAY['itemCount','setRequired']::text[];
    WHEN 'agency.custom_field.backfill.cancelled' THEN RETURN actual_keys=ARRAY['previousStatus']::text[];
    WHEN 'client.custom_fields.backfilled','claim.custom_fields.backfilled' THEN RETURN actual_keys=ARRAY['backfillId','fieldId']::text[];
    ELSE RETURN false;
  END CASE;
END $$;

COMMIT;
