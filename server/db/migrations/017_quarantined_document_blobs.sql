ALTER TABLE documents
  ADD COLUMN storage_key text,
  ADD COLUMN content_sha256 text;

ALTER TABLE documents
  ADD CONSTRAINT documents_storage_key_shape CHECK (
    storage_key IS NULL OR storage_key !~ '(^/|(^|/)\.\.?(/|$)|\\)'
  ),
  ADD CONSTRAINT documents_content_sha256_shape CHECK (
    content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$'
  ),
  ADD CONSTRAINT documents_blob_state_consistency CHECK (
    (storage_key IS NULL AND content_sha256 IS NULL AND status IN ('metadata_only','archived') AND scan_status='not_uploaded') OR
    (storage_key IS NOT NULL AND content_sha256 IS NOT NULL AND byte_size > 0 AND status IN ('quarantined','available_internal','archived') AND scan_status IN ('pending','clean','rejected'))
  );

COMMENT ON COLUMN documents.storage_key IS 'Opaque relative key in private storage; never a public URL.';
COMMENT ON COLUMN documents.content_sha256 IS 'SHA-256 digest of received bytes; does not indicate malware scan status.';
