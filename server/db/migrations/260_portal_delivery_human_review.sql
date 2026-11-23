BEGIN;

CREATE TABLE portal_delivery_review_events (
  event_id uuid PRIMARY KEY,
  agency_id uuid NOT NULL,
  intent_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  review_version integer NOT NULL CHECK(review_version BETWEEN 1 AND 1000000),
  decision text NOT NULL CHECK(decision IN ('confirmed_delivered','confirmed_not_delivered','deferred','reopened')),
  evidence_source text NOT NULL CHECK(evidence_source IN ('provider_console','customer_confirmation','insufficient_evidence','new_evidence')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(agency_id,intent_id) REFERENCES portal_delivery_outbox(agency_id,id) ON DELETE RESTRICT,
  UNIQUE(agency_id,intent_id,review_version),
  CHECK ((decision IN ('confirmed_delivered','confirmed_not_delivered') AND evidence_source='provider_console')
    OR (decision='deferred' AND evidence_source='insufficient_evidence')
    OR (decision='reopened' AND evidence_source='new_evidence'))
);
ALTER TABLE portal_delivery_review_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_delivery_review_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_delivery_review_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON portal_delivery_review_events FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT (agency_id,id,kind,channel,status,attempts,created_at,created_by) ON portal_delivery_outbox TO ocs_portal_delivery_transition;
GRANT SELECT (agency_id,intent_id,review_version,decision,evidence_source,occurred_at) ON portal_delivery_review_events TO ocs_portal_delivery_transition;
GRANT INSERT (event_id,agency_id,intent_id,actor_id,review_version,decision,evidence_source) ON portal_delivery_review_events TO ocs_portal_delivery_transition;

CREATE INDEX portal_delivery_review_events_latest_idx
  ON portal_delivery_review_events(agency_id,intent_id,review_version DESC);

CREATE FUNCTION public.reject_portal_delivery_review_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION 'portal delivery review history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_delivery_review_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_review_events_immutable
  BEFORE UPDATE OR DELETE ON public.portal_delivery_review_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_delivery_review_mutation();

CREATE FUNCTION public.app_list_portal_delivery_reviews(
  p_agency_id uuid,p_limit integer,p_before_created_at timestamptz DEFAULT NULL,p_before_intent_id uuid DEFAULT NULL
) RETURNS TABLE(intent_id uuid,kind text,channel text,attempts integer,created_at timestamptz,cursor_created_at text,
  review_version integer,review_state text,last_evidence_source text,last_reviewed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF session_user<>'ocs_app' OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101
    OR ((p_before_created_at IS NULL)<>(p_before_intent_id IS NULL)) THEN
    RAISE EXCEPTION 'portal delivery review read is not authorized' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT outbox.id,outbox.kind,outbox.channel,outbox.attempts,outbox.created_at,
    to_char(outbox.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    COALESCE(latest.review_version,0),
    CASE WHEN latest.decision IN ('confirmed_delivered','confirmed_not_delivered') THEN latest.decision ELSE 'open' END,
    latest.evidence_source,latest.occurred_at
  FROM public.portal_delivery_outbox outbox
  LEFT JOIN LATERAL (
    SELECT event.review_version,event.decision,event.evidence_source,event.occurred_at
    FROM public.portal_delivery_review_events event
    WHERE event.agency_id=outbox.agency_id AND event.intent_id=outbox.id
    ORDER BY event.review_version DESC LIMIT 1
  ) latest ON true
  WHERE outbox.agency_id=p_agency_id AND outbox.delivery_mode='provider' AND outbox.status='review_required'
    AND (p_before_created_at IS NULL OR (outbox.created_at,outbox.id)<(p_before_created_at,p_before_intent_id))
  ORDER BY outbox.created_at DESC,outbox.id DESC LIMIT p_limit;
END $$;

CREATE FUNCTION public.app_record_portal_delivery_review(
  p_agency_id uuid,p_intent_id uuid,p_expected_version integer,p_decision text,p_evidence_source text
) RETURNS TABLE(intent_id uuid,review_version integer,review_state text,last_evidence_source text,last_reviewed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor uuid; item record; current_version integer; current_decision text; next_version integer;
BEGIN
  actor:=NULLIF(current_setting('ocs.actor_id',true),'')::uuid;
  IF session_user<>'ocs_app' OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR actor IS NULL OR p_intent_id IS NULL OR p_expected_version IS NULL OR p_expected_version NOT BETWEEN 0 AND 999999
    OR p_decision NOT IN ('confirmed_delivered','confirmed_not_delivered','deferred','reopened')
    OR p_evidence_source NOT IN ('provider_console','customer_confirmation','insufficient_evidence','new_evidence') THEN
    RAISE EXCEPTION 'portal delivery review decision is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT outbox.id,outbox.status,outbox.created_by INTO item
  FROM public.portal_delivery_outbox outbox
  WHERE outbox.agency_id=p_agency_id AND outbox.id=p_intent_id AND outbox.delivery_mode='provider'
  FOR UPDATE;
  IF NOT FOUND OR item.status<>'review_required' THEN
    RAISE EXCEPTION 'portal delivery review item not found' USING ERRCODE='P0002';
  END IF;
  SELECT COALESCE(max(event.review_version),0),
    (array_agg(event.decision ORDER BY event.review_version DESC))[1]
  INTO current_version,current_decision
  FROM public.portal_delivery_review_events event
  WHERE event.agency_id=p_agency_id AND event.intent_id=p_intent_id;
  IF current_version<>p_expected_version THEN
    RAISE EXCEPTION 'portal delivery review version changed' USING ERRCODE='40001';
  END IF;
  IF current_version>=1000000 THEN
    RAISE EXCEPTION 'portal delivery review history limit reached' USING ERRCODE='22003';
  END IF;
  IF (p_decision IN ('confirmed_delivered','confirmed_not_delivered') AND p_evidence_source<>'provider_console')
    OR (p_decision='deferred' AND p_evidence_source<>'insufficient_evidence')
    OR (p_decision='reopened' AND (p_evidence_source<>'new_evidence' OR current_decision IS NULL OR current_decision NOT IN ('confirmed_delivered','confirmed_not_delivered')))
    OR (current_decision IN ('confirmed_delivered','confirmed_not_delivered') AND p_decision<>'reopened')
    OR (p_decision='reopened' AND current_decision IS DISTINCT FROM 'confirmed_delivered' AND current_decision IS DISTINCT FROM 'confirmed_not_delivered') THEN
    RAISE EXCEPTION 'portal delivery review evidence does not match decision' USING ERRCODE='22023';
  END IF;
  next_version:=current_version+1;
  INSERT INTO public.portal_delivery_review_events(event_id,agency_id,intent_id,actor_id,review_version,decision,evidence_source)
    VALUES(gen_random_uuid(),p_agency_id,p_intent_id,actor,next_version,p_decision,p_evidence_source);
  RETURN QUERY SELECT p_intent_id,next_version,
    CASE WHEN p_decision IN ('confirmed_delivered','confirmed_not_delivered') THEN p_decision ELSE 'open' END,
    p_evidence_source,clock_timestamp();
END $$;

ALTER FUNCTION public.app_list_portal_delivery_reviews(uuid,integer,timestamptz,uuid) OWNER TO ocs_portal_delivery_transition;
ALTER FUNCTION public.app_record_portal_delivery_review(uuid,uuid,integer,text,text) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_list_portal_delivery_reviews(uuid,integer,timestamptz,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_record_portal_delivery_review(uuid,uuid,integer,text,text) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_list_portal_delivery_reviews(uuid,integer,timestamptz,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION public.app_record_portal_delivery_review(uuid,uuid,integer,text,text) TO ocs_app;
COMMENT ON TABLE public.portal_delivery_review_events IS
  'Append-only human review decisions for ambiguous provider delivery. Stores no destination, message, free-text note, receipt, or retry request.';
COMMENT ON FUNCTION public.app_list_portal_delivery_reviews(uuid,integer,timestamptz,uuid) IS
  'Returns tenant-scoped, payload-free provider delivery review metadata. Requires the verified application tenant context.';
COMMENT ON FUNCTION public.app_record_portal_delivery_review(uuid,uuid,integer,text,text) IS
  'Appends an independent human review event with exact-version concurrency. It never changes the outbox or invokes/retries a provider.';

COMMIT;
