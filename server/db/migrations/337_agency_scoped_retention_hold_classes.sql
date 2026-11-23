BEGIN;

-- Agencies cannot create class-wide legal hold markers for platform-scoped
-- resources, even if an API schema is bypassed and the SECURITY DEFINER
-- function is invoked directly. Existing records remain readable/releasable.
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
  IF p_data_class IN (
    'staff_session','auth_principal','auth_identity_binding','agency_record','auth_session',
    'platform_operator','platform_operator_event','support_access_grant','support_access_grant_event',
    'support_access_grant_idempotency','oidc_login_transaction','cryptographic_key_registry','rate_limit_window'
  ) THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  -- Shared with claim-export retention's session lock so a class-wide hold
  -- commits atomically with respect to metadata and private-byte cleanup.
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

COMMIT;
