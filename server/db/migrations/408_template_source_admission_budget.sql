BEGIN;
-- Local technical admission ceilings, not a commercial/production quota approval.
-- Immutable assets are the ledger. No purge, resettable counter or client GUC override.
CREATE FUNCTION public.app_check_template_source_budget(p_member uuid,p_role text,p_draft uuid,p_version integer,p_bytes integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE parent record; assets bigint; bytes bigint; history bigint;
BEGIN
 IF NOT public.app_lock_template_source_asset_authority(p_member,p_role) THEN RETURN 'denied';END IF;
 IF p_draft IS NULL OR p_version IS NULL OR p_version<1 OR p_bytes IS NULL OR p_bytes<8 OR p_bytes>2097152 THEN RETURN 'invalid';END IF;
 -- A snapshot taken before the agency lock must never admit against stale totals.
 -- Current intake uses READ COMMITTED; other isolation levels fail closed.
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN 'isolation';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('template-source-budget:'||public.app_current_agency()::text,0));
 SELECT version,status INTO parent FROM public.agency_document_template_drafts WHERE agency_id=public.app_current_agency() AND id=p_draft FOR UPDATE;
 IF NOT FOUND THEN RETURN 'not_found';END IF;
 IF parent.status<>'draft' OR parent.version<>p_version THEN RETURN 'stale';END IF;
 SELECT count(*),COALESCE(sum(byte_size::bigint),0),count(*) FILTER(WHERE template_draft_id=p_draft) INTO assets,bytes,history FROM public.document_template_source_assets WHERE agency_id=public.app_current_agency();
 IF history>=16 THEN RETURN 'quota_history';END IF;
 IF assets>=256 THEN RETURN 'quota_assets';END IF;
 IF bytes+p_bytes>134217728 THEN RETURN 'quota_bytes';END IF;
 RETURN 'eligible';
END $$;
REVOKE ALL ON FUNCTION public.app_check_template_source_budget(uuid,text,uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_check_template_source_budget(uuid,text,uuid,integer,integer) TO ocs_app;
CREATE FUNCTION public.guard_template_source_asset_budget() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE outcome text;
BEGIN
 outcome:=public.app_check_template_source_budget(NEW.created_by_membership,NEW.created_by_role,NEW.template_draft_id,NEW.template_version,NEW.byte_size);
 IF NEW.agency_id IS DISTINCT FROM public.app_current_agency() OR outcome<>'eligible' THEN RAISE EXCEPTION 'template source admission budget unavailable' USING ERRCODE='23514',DETAIL=outcome;END IF;
 RETURN NEW;
END $$;
-- Alphabetic ordering takes the agency budget lock before the existing intake parent lock.
CREATE TRIGGER template_source_asset_budget BEFORE INSERT ON public.document_template_source_assets FOR EACH ROW EXECUTE FUNCTION public.guard_template_source_asset_budget();
REVOKE ALL ON FUNCTION public.guard_template_source_asset_budget() FROM PUBLIC;
COMMIT;
