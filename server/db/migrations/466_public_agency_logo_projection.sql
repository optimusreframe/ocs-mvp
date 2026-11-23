BEGIN;
CREATE ROLE ocs_agency_logo_public_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_agency_logo_public_reader;
GRANT EXECUTE ON FUNCTION public.app_current_agency(),public.app_is_agency_logo_admin() TO ocs_agency_logo_public_reader;
GRANT SELECT(id,status,settings_version) ON agencies TO ocs_agency_logo_public_reader;
GRANT SELECT(agency_id,state,asset_id,asset_version,asset_sha256) ON agency_logo_publications TO ocs_agency_logo_public_reader;
GRANT SELECT(agency_id,id,asset_version,content_sha256,byte_size,media_type,image_profile,width,height) ON agency_logo_assets TO ocs_agency_logo_public_reader;
GRANT SELECT(agency_id,asset_id,status) ON agency_logo_scan_jobs TO ocs_agency_logo_public_reader;
GRANT SELECT(agency_id,asset_id,asset_version,content_sha256,byte_size,image_profile,width,height,outcome) ON agency_logo_scan_attestations TO ocs_agency_logo_public_reader;
CREATE POLICY agency_logo_public_pointer_read ON agency_logo_publications FOR SELECT TO ocs_agency_logo_public_reader USING(agency_id=app_current_agency());
CREATE POLICY agency_logo_public_asset_read ON agency_logo_assets FOR SELECT TO ocs_agency_logo_public_reader USING(agency_id=app_current_agency());
CREATE FUNCTION public.app_read_public_agency_logo()
RETURNS TABLE(settings_version integer,asset_id uuid,asset_version integer,content_sha256 text,byte_size integer,media_type text,image_profile text,width integer,height integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT a.settings_version,s.id,s.asset_version,s.content_sha256::text,s.byte_size,s.media_type,s.image_profile,s.width,s.height
 FROM public.agencies a JOIN public.agency_logo_publications p ON p.agency_id=a.id AND p.state='published'
 JOIN public.agency_logo_assets s ON s.agency_id=p.agency_id AND s.id=p.asset_id AND s.asset_version=p.asset_version AND s.content_sha256=p.asset_sha256
 JOIN public.agency_logo_scan_jobs j ON j.agency_id=s.agency_id AND j.asset_id=s.id AND j.status='clean'
 JOIN public.agency_logo_scan_attestations t ON t.agency_id=s.agency_id AND t.asset_id=s.id AND t.outcome='clean' AND t.asset_version=s.asset_version AND t.content_sha256=s.content_sha256 AND t.byte_size=s.byte_size AND t.image_profile=s.image_profile AND t.width=s.width AND t.height=s.height
 WHERE a.id=public.app_current_agency() AND a.status='active' AND s.media_type='image/png' AND s.image_profile='ocs-agency-logo-static-png-v1'
$$;
ALTER FUNCTION public.app_read_public_agency_logo() OWNER TO ocs_agency_logo_public_reader;
REVOKE ALL ON FUNCTION public.app_read_public_agency_logo() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_read_public_agency_logo() TO ocs_app;
COMMENT ON FUNCTION public.app_read_public_agency_logo() IS 'Internal fixed pinned-agency projection for anonymous PNG route. No selector, private key/contact field or write authority. Exact published pointer plus clean byte/profile attestation, never raw intake availability.';
COMMIT;
