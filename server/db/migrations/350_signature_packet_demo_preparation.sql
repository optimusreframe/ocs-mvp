BEGIN;

CREATE TABLE public.signature_packets (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES public.agencies(id) ON DELETE RESTRICT,
  approval_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  document_id uuid NOT NULL,
  document_label text NOT NULL CHECK (length(document_label) BETWEEN 1 AND 255),
  document_version integer NOT NULL CHECK (document_version > 0),
  document_sha256 text NOT NULL CHECK (document_sha256 ~ '^[a-f0-9]{64}$'),
  signer_snapshot jsonb NOT NULL CHECK (
    jsonb_typeof(signer_snapshot)='array'
    AND jsonb_array_length(signer_snapshot) BETWEEN 2 AND 10
    AND octet_length(signer_snapshot::text)<=8192
  ),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'prepared' CHECK (status='prepared'),
  version integer NOT NULL DEFAULT 1 CHECK (version=1),
  prepared_by uuid NOT NULL REFERENCES public.auth_principals(id) ON DELETE RESTRICT,
  prepared_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,approval_id),
  FOREIGN KEY (agency_id,approval_id) REFERENCES public.approval_requests(agency_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (agency_id,claim_id) REFERENCES public.claims(agency_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (agency_id,document_id) REFERENCES public.documents(agency_id,id) ON DELETE RESTRICT
);

CREATE INDEX signature_packets_claim_prepared_idx
  ON public.signature_packets(agency_id,claim_id,prepared_at DESC,id DESC);

ALTER TABLE public.signature_packets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signature_packets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.signature_packets
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());

REVOKE ALL ON public.signature_packets FROM PUBLIC,ocs_app;
GRANT SELECT,INSERT ON public.signature_packets TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_current_agency() TO ocs_app;

COMMENT ON TABLE public.signature_packets IS
  'Immutable internal prepared-signature packet snapshots. Stores only tenant-scoped document version/hash and ordered signer references. It does not send invitations, capture signatures, create signed files, or assert legal effect.';

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_signature_packet_demo;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='signature_packet.prepared'
    OR public.ocs_audit_event_type_is_reviewed_before_signature_packet_demo(p_event_type)
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed_before_signature_packet_demo(text) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb)
  RENAME TO ocs_audit_event_shape_is_safe_before_signature_packet_demo;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='signature_packet.prepared'
    THEN jsonb_typeof(p_changes)='object'
      AND (SELECT array_agg(object_key ORDER BY object_key)
        FROM jsonb_object_keys(p_changes) AS keys(object_key))=ARRAY['documentVersion','signerCount','status']::text[]
      AND p_changes->>'status'='prepared'
      AND jsonb_typeof(p_changes->'documentVersion')='number'
      AND (p_changes->>'documentVersion') ~ '^[1-9][0-9]{0,8}$'
      AND jsonb_typeof(p_changes->'signerCount')='number'
      AND (p_changes->>'signerCount') ~ '^(2|[3-9]|10)$'
    ELSE public.ocs_audit_event_shape_is_safe_before_signature_packet_demo(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe_before_signature_packet_demo(text,jsonb) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_signature_packet_demo;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='signature_packet.prepared'
    THEN jsonb_typeof(p_changes)='object'
      AND public.ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
      AND public.ocs_audit_event_type_is_reviewed(p_event_type)
      AND public.ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_changes_are_safe_before_signature_packet_demo(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe_before_signature_packet_demo(text,jsonb) FROM PUBLIC;

COMMIT;
