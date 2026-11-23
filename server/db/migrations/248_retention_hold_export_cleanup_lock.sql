BEGIN;

CREATE OR REPLACE FUNCTION app_create_retention_hold(p_agency_id uuid,p_hold_id uuid,p_data_class text,p_reference text,p_event_id uuid)
RETURNS TABLE(outcome text,hold_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; created_row public.agency_retention_holds%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR actor_id IS NULL
    OR p_hold_id IS NULL OR p_event_id IS NULL OR p_data_class IS NULL OR p_reference IS NULL
    OR length(btrim(p_reference)) NOT BETWEEN 1 AND 160 OR p_reference ~ '[[:cntrl:]]' THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    JOIN public.auth_principals principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
  END IF;
  -- Shared with claim-export retention's session lock. The lock serializes a
  -- class-wide hold commit against both the metadata and private-byte cleanup.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||p_data_class,0));
  IF EXISTS(SELECT 1 FROM public.agency_retention_holds hold WHERE hold.agency_id=p_agency_id
    AND hold.data_class=p_data_class AND hold.reference=btrim(p_reference) AND hold.status='active') THEN
    RETURN QUERY SELECT 'duplicate'::text,NULL::jsonb; RETURN;
  END IF;
  INSERT INTO public.agency_retention_holds(id,agency_id,data_class,reference,created_by)
    VALUES(p_hold_id,p_agency_id,p_data_class,btrim(p_reference),actor_id) RETURNING * INTO created_row;
  INSERT INTO public.agency_retention_hold_events(event_id,agency_id,hold_id,actor_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,p_agency_id,created_row.id,actor_id,'created',NULL,'active',1);
  RETURN QUERY SELECT 'created'::text,jsonb_build_object('id',created_row.id,'dataClass',created_row.data_class,'scope','data_class',
    'reference',created_row.reference,'status',created_row.status,'version',created_row.version,
    'createdBy',created_row.created_by,'releasedBy',created_row.released_by,'createdAt',created_row.created_at,'releasedAt',created_row.released_at);
END $$;

CREATE OR REPLACE FUNCTION app_release_retention_hold(p_agency_id uuid,p_hold_id uuid,p_expected_version integer,p_event_id uuid)
RETURNS TABLE(outcome text,hold_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; hold_class text; current_row public.agency_retention_holds%ROWTYPE; updated_row public.agency_retention_holds%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR actor_id IS NULL
    OR p_hold_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    JOIN public.auth_principals principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active') THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
  END IF;
  SELECT hold.data_class INTO hold_class FROM public.agency_retention_holds hold
    WHERE hold.agency_id=p_agency_id AND hold.id=p_hold_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||hold_class,0));
  SELECT hold.* INTO current_row FROM public.agency_retention_holds hold
    WHERE hold.agency_id=p_agency_id AND hold.id=p_hold_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.status<>'active' THEN RETURN QUERY SELECT 'not_active'::text,NULL::jsonb; RETURN; END IF;
  UPDATE public.agency_retention_holds hold SET status='released',version=hold.version+1,released_by=actor_id,
    released_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE hold.agency_id=p_agency_id AND hold.id=p_hold_id RETURNING hold.* INTO updated_row;
  INSERT INTO public.agency_retention_hold_events(event_id,agency_id,hold_id,actor_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,p_agency_id,updated_row.id,actor_id,'released',current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'released'::text,jsonb_build_object('id',updated_row.id,'dataClass',updated_row.data_class,'scope','data_class',
    'reference',updated_row.reference,'status',updated_row.status,'version',updated_row.version,
    'createdBy',updated_row.created_by,'releasedBy',updated_row.released_by,'createdAt',updated_row.created_at,'releasedAt',updated_row.released_at);
END $$;

COMMIT;
