BEGIN;

ALTER TABLE agencies
  ADD COLUMN legal_name text,
  ADD COLUMN contact_email text,
  ADD COLUMN contact_phone text,
  ADD COLUMN city text,
  ADD COLUMN website text,
  ADD COLUMN licensed_states text[],
  ADD COLUMN brand_color text;

ALTER TABLE agencies
  ADD CONSTRAINT agencies_legal_name_profile_check
    CHECK (legal_name IS NULL OR length(btrim(legal_name)) BETWEEN 1 AND 120),
  ADD CONSTRAINT agencies_contact_email_profile_check
    CHECK (contact_email IS NULL OR (length(contact_email) <= 254 AND contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  ADD CONSTRAINT agencies_contact_phone_profile_check
    CHECK (contact_phone IS NULL OR (length(contact_phone) <= 32 AND contact_phone ~ '^[0-9+(). -]*$')),
  ADD CONSTRAINT agencies_city_profile_check
    CHECK (city IS NULL OR length(city) <= 100),
  ADD CONSTRAINT agencies_website_profile_check
    CHECK (website IS NULL OR (length(website) <= 2048 AND (website = '' OR lower(website) ~ '^https?://'))),
  ADD CONSTRAINT agencies_licensed_states_profile_check
    CHECK (licensed_states IS NULL OR cardinality(licensed_states) BETWEEN 1 AND 25),
  ADD CONSTRAINT agencies_brand_color_profile_check
    CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9A-Fa-f]{6}$');

CREATE FUNCTION app_provision_first_agency_with_profile(
  p_session_hash bytea,
  p_agency_id uuid,
  p_membership_id uuid,
  p_workflow_id uuid,
  p_display_name text,
  p_profile jsonb,
  p_request_id text
) RETURNS TABLE (
  agency_id uuid,
  display_name text,
  membership_id uuid,
  role text,
  created boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  provisioned record;
  profile_legal_name text;
  profile_contact_email text;
  profile_contact_phone text;
  profile_city text;
  profile_website text;
  profile_licensed_states text[];
  profile_brand_color text;
BEGIN
  IF p_profile IS NULL OR jsonb_typeof(p_profile) <> 'object'
    OR (SELECT count(*) FROM jsonb_object_keys(p_profile)) <> 7
    OR NOT (p_profile ?& ARRAY['legalName','contactEmail','phone','city','website','licensedStates','brandColor'])
    OR jsonb_typeof(p_profile->'legalName') <> 'string'
    OR jsonb_typeof(p_profile->'contactEmail') <> 'string'
    OR jsonb_typeof(p_profile->'phone') <> 'string'
    OR jsonb_typeof(p_profile->'city') <> 'string'
    OR jsonb_typeof(p_profile->'website') <> 'string'
    OR jsonb_typeof(p_profile->'licensedStates') <> 'array'
    OR jsonb_typeof(p_profile->'brandColor') <> 'string' THEN
    RETURN;
  END IF;

  profile_legal_name := btrim(p_profile->>'legalName');
  profile_contact_email := btrim(p_profile->>'contactEmail');
  profile_contact_phone := btrim(p_profile->>'phone');
  profile_city := btrim(p_profile->>'city');
  profile_website := btrim(p_profile->>'website');
  profile_brand_color := p_profile->>'brandColor';
  IF length(profile_legal_name) NOT BETWEEN 1 AND 120
    OR profile_legal_name ~ '[[:cntrl:]]'
    OR length(profile_contact_email) NOT BETWEEN 3 AND 254
    OR profile_contact_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    OR length(profile_contact_phone) > 32
    OR profile_contact_phone !~ '^[0-9+(). -]*$'
    OR length(profile_city) > 100 OR profile_city ~ '[[:cntrl:]]'
    OR length(profile_website) > 2048
    OR (profile_website <> '' AND lower(profile_website) !~ '^https?://')
    OR profile_brand_color !~ '^#[0-9A-Fa-f]{6}$'
    OR jsonb_array_length(p_profile->'licensedStates') NOT BETWEEN 1 AND 25
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_profile->'licensedStates') AS state WHERE jsonb_typeof(state) <> 'string' OR state #>> '{}' !~ '^[A-Z]{2}$') THEN
    RETURN;
  END IF;

  SELECT array_agg(state ORDER BY state) INTO profile_licensed_states
  FROM (SELECT DISTINCT jsonb_array_elements_text(p_profile->'licensedStates') AS state) AS states;
  IF cardinality(profile_licensed_states) <> jsonb_array_length(p_profile->'licensedStates') THEN
    RETURN;
  END IF;

  SELECT * INTO provisioned FROM public.app_provision_first_agency(
    p_session_hash,p_agency_id,p_membership_id,p_workflow_id,p_display_name,p_request_id
  );
  IF NOT FOUND THEN RETURN; END IF;

  IF provisioned.created THEN
    UPDATE public.agencies SET legal_name=profile_legal_name, contact_email=profile_contact_email,
      contact_phone=NULLIF(profile_contact_phone,''), city=NULLIF(profile_city,''),
      website=NULLIF(profile_website,''), licensed_states=profile_licensed_states,
      brand_color=profile_brand_color
    WHERE id=provisioned.agency_id;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.agencies AS agency
      WHERE agency.id=provisioned.agency_id
        AND agency.legal_name=profile_legal_name
        AND agency.contact_email=profile_contact_email
        AND agency.contact_phone IS NOT DISTINCT FROM NULLIF(profile_contact_phone,'')
        AND agency.city IS NOT DISTINCT FROM NULLIF(profile_city,'')
        AND agency.website IS NOT DISTINCT FROM NULLIF(profile_website,'')
        AND agency.licensed_states=profile_licensed_states
        AND agency.brand_color=profile_brand_color
    ) THEN
      RAISE EXCEPTION 'First-agency profile replay conflicts with the original request.' USING ERRCODE='23505';
    END IF;
  END IF;

  RETURN QUERY SELECT provisioned.agency_id,provisioned.display_name,
    provisioned.membership_id,provisioned.role,provisioned.created;
END
$$;

REVOKE ALL ON FUNCTION app_provision_first_agency(bytea,uuid,uuid,uuid,text,text) FROM ocs_app;
REVOKE ALL ON FUNCTION app_provision_first_agency_with_profile(bytea,uuid,uuid,uuid,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_provision_first_agency_with_profile(bytea,uuid,uuid,uuid,text,jsonb,text) TO ocs_app;

COMMIT;
