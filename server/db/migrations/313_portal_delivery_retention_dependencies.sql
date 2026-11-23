BEGIN;

DROP FUNCTION public.app_read_portal_delivery_retention_inventory(timestamptz);

CREATE FUNCTION public.app_read_portal_delivery_retention_inventory(p_cutoff timestamptz)
RETURNS TABLE(delivery_mode text,status text,total_count integer,older_than_count integer,
  transition_event_count integer,review_event_count integer,stepup_challenge_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant_id uuid:=public.app_current_agency();
BEGIN
  IF tenant_id IS NULL OR p_cutoff IS NULL OR p_cutoff>clock_timestamp() THEN
    RAISE EXCEPTION 'retention inventory scope unavailable' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
    SELECT outbox.delivery_mode,outbox.status,count(*)::integer,
      count(*) FILTER (WHERE outbox.created_at<=p_cutoff)::integer,
      sum(dependencies.transition_events)::integer,
      sum(dependencies.review_events)::integer,
      sum(dependencies.stepup_challenges)::integer
    FROM public.portal_delivery_outbox AS outbox
    CROSS JOIN LATERAL (
      SELECT
        (SELECT count(*)::integer FROM public.portal_delivery_outbox_events event
          WHERE event.agency_id=outbox.agency_id AND event.intent_id=outbox.id) AS transition_events,
        (SELECT count(*)::integer FROM public.portal_delivery_review_events event
          WHERE event.agency_id=outbox.agency_id AND event.intent_id=outbox.id) AS review_events,
        (SELECT count(*)::integer FROM public.policyholder_portal_stepup_challenges challenge
          WHERE challenge.agency_id=outbox.agency_id AND challenge.delivery_intent_id=outbox.id) AS stepup_challenges
    ) AS dependencies
    WHERE outbox.agency_id=tenant_id
    GROUP BY outbox.delivery_mode,outbox.status
    ORDER BY outbox.delivery_mode,outbox.status;
END
$$;

REVOKE ALL ON FUNCTION public.app_read_portal_delivery_retention_inventory(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_read_portal_delivery_retention_inventory(timestamptz) TO ocs_app;
COMMENT ON FUNCTION public.app_read_portal_delivery_retention_inventory(timestamptz) IS
  'Returns tenant-scoped aggregate delivery counts and linked transition/review/challenge evidence counts only; never returns identifiers or payloads and enables no deletion.';

COMMIT;
