BEGIN;

CREATE INDEX portal_delivery_outbox_events_intent_idx
  ON public.portal_delivery_outbox_events(agency_id,intent_id);

COMMENT ON INDEX public.portal_delivery_outbox_events_intent_idx IS
  'Supports tenant-scoped outbox evidence counts and parent intent lifecycle checks.';

COMMIT;
