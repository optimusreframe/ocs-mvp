BEGIN;

-- Expose only tenant-scoped counts for a time-window inventory. Delivery
-- payloads, destinations, identifiers and receipts remain inaccessible.
CREATE INDEX portal_delivery_outbox_retention_inventory_idx
  ON public.portal_delivery_outbox(agency_id,delivery_mode,status,created_at);

CREATE FUNCTION public.app_read_portal_delivery_retention_inventory(p_cutoff timestamptz)
RETURNS TABLE(delivery_mode text,status text,total_count integer,older_than_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant_id uuid:=public.app_current_agency();
BEGIN
  IF tenant_id IS NULL OR p_cutoff IS NULL OR p_cutoff>clock_timestamp() THEN
    RAISE EXCEPTION 'retention inventory scope unavailable' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
    SELECT outbox.delivery_mode,outbox.status,count(*)::integer,
      count(*) FILTER (WHERE outbox.created_at<=p_cutoff)::integer
    FROM public.portal_delivery_outbox AS outbox
    WHERE outbox.agency_id=tenant_id
    GROUP BY outbox.delivery_mode,outbox.status
    ORDER BY outbox.delivery_mode,outbox.status;
END
$$;

REVOKE ALL ON FUNCTION public.app_read_portal_delivery_retention_inventory(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_read_portal_delivery_retention_inventory(timestamptz) TO ocs_app;

COMMIT;
