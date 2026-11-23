BEGIN;

CREATE OR REPLACE FUNCTION enforce_scanner_document_transition() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  BEGIN
    IF current_user='ocs_app' THEN
      IF TG_OP='INSERT' THEN
        IF NOT (
          (NEW.status='metadata_only' AND NEW.scan_status='not_uploaded' AND NEW.visibility='internal') OR
          (NEW.document_type IN ('policy_source','generated_template') AND NEW.status='quarantined' AND NEW.scan_status='pending'
            AND NEW.visibility='internal' AND NEW.classification='internal'
            AND NEW.storage_key IS NOT NULL AND NEW.content_sha256 IS NOT NULL AND NEW.byte_size>0)
        ) THEN
          RAISE EXCEPTION 'web application may register metadata only or approved private quarantined content'
            USING ERRCODE='42501';
        END IF;
      ELSE
        IF NEW.scan_status IN ('clean','rejected') OR NEW.status='available_internal' THEN
          IF NOT (
            OLD.status='available_internal' AND OLD.scan_status='clean'
            AND NEW.status='archived' AND NEW.scan_status='clean'
            AND OLD.visibility='internal' AND NEW.visibility='internal'
            AND NEW.storage_key IS NOT DISTINCT FROM OLD.storage_key
            AND NEW.content_sha256 IS NOT DISTINCT FROM OLD.content_sha256
            AND NEW.byte_size IS NOT DISTINCT FROM OLD.byte_size
            AND NEW.file_name IS NOT DISTINCT FROM OLD.file_name
            AND NEW.media_type IS NOT DISTINCT FROM OLD.media_type
            AND NEW.document_type IS NOT DISTINCT FROM OLD.document_type
            AND NEW.classification IS NOT DISTINCT FROM OLD.classification
            AND NEW.client_id IS NOT DISTINCT FROM OLD.client_id
            AND NEW.claim_id IS NOT DISTINCT FROM OLD.claim_id
            AND NEW.property_id IS NOT DISTINCT FROM OLD.property_id
            AND NEW.policy_id IS NOT DISTINCT FROM OLD.policy_id
            AND NEW.policyholder_id IS NOT DISTINCT FROM OLD.policyholder_id
          ) AND NOT (
            OLD.status='archived' AND OLD.scan_status='clean'
            AND NEW.status='available_internal' AND NEW.scan_status='clean'
            AND OLD.visibility='internal' AND NEW.visibility='internal'
            AND NEW.storage_key IS NOT DISTINCT FROM OLD.storage_key
            AND NEW.content_sha256 IS NOT DISTINCT FROM OLD.content_sha256
            AND NEW.byte_size IS NOT DISTINCT FROM OLD.byte_size
            AND NEW.file_name IS NOT DISTINCT FROM OLD.file_name
            AND NEW.media_type IS NOT DISTINCT FROM OLD.media_type
            AND NEW.document_type IS NOT DISTINCT FROM OLD.document_type
            AND NEW.classification IS NOT DISTINCT FROM OLD.classification
            AND NEW.client_id IS NOT DISTINCT FROM OLD.client_id
            AND NEW.claim_id IS NOT DISTINCT FROM OLD.claim_id
            AND NEW.property_id IS NOT DISTINCT FROM OLD.property_id
            AND NEW.policy_id IS NOT DISTINCT FROM OLD.policy_id
            AND NEW.policyholder_id IS NOT DISTINCT FROM OLD.policyholder_id
          ) THEN
            RAISE EXCEPTION 'web application cannot set scanner results or restore unverified content'
              USING ERRCODE='42501';
          END IF;
        END IF;
        IF NEW.scan_status<>OLD.scan_status AND NOT (OLD.scan_status='not_uploaded' AND NEW.scan_status='pending' AND NEW.status='quarantined') THEN
          RAISE EXCEPTION 'web application cannot change scan state' USING ERRCODE='42501';
        END IF;
      END IF;
    END IF;
    IF current_user='ocs_scanner' THEN
      IF TG_OP='INSERT' OR OLD.agency_id<>NEW.agency_id OR OLD.status<>'quarantined' OR OLD.scan_status<>'pending' THEN
        RAISE EXCEPTION 'scanner may update only pending quarantined content' USING ERRCODE='42501';
      END IF;
      IF NOT ((NEW.status='quarantined' AND NEW.scan_status IN ('pending','rejected')) OR
              (NEW.status='available_internal' AND NEW.scan_status='clean')) THEN
        RAISE EXCEPTION 'scanner transition is not allowed' USING ERRCODE='42501';
      END IF;
    END IF;
    RETURN NEW;
  END
  $$;

COMMIT;
