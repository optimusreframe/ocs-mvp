BEGIN;

CREATE FUNCTION ocs_audit_json_value_is_safe(p_event_type text,p_value jsonb,p_depth integer DEFAULT 0)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  entry record;
  nested jsonb;
  normalized_key text;
BEGIN
  IF jsonb_typeof(p_value)='array' THEN
    FOR nested IN SELECT value FROM jsonb_array_elements(p_value) LOOP
      IF NOT ocs_audit_json_value_is_safe(p_event_type,nested,p_depth+1) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  END IF;
  IF jsonb_typeof(p_value)<>'object' THEN RETURN true; END IF;

  FOR entry IN SELECT key,value FROM jsonb_each(p_value) LOOP
    normalized_key := regexp_replace(lower(entry.key),'[^a-z0-9]','','g');
    IF normalized_key IN (
      'accountnumber','address','addressline1','acceptedvalues','bankaccountnumber','body',
      'candidates','cardnumber','claimantname','claimnumber','content','creditcardnumber',
      'dateofbirth','decisionnote','description','dob','email','filename','lendername',
      'loanaccountnumber','message','mortgageaccountnumber','name','note','password','phone',
      'policyholdername','policynumber','prompt','rawtext','response','routingnumber',
      'reviewnote','sourcemessageid','sourcerecordid','sourcerowid','sourceactivityid',
      'sourcecontentsha256','ssn','socialsecuritynumber','subject','summary','text',
      'title','taxid','token','value'
    ) THEN RETURN false; END IF;

    IF normalized_key='reason' THEN
      IF p_depth<>0 THEN RETURN false; END IF;
      IF p_event_type='claim.transitioned' THEN
        IF jsonb_typeof(entry.value)<>'string' OR char_length(entry.value #>> '{}')>500 THEN RETURN false; END IF;
      ELSIF p_event_type IN ('document.scan_rejected','document.scan_unavailable') THEN
        IF jsonb_typeof(entry.value)<>'string' OR (entry.value #>> '{}') !~ '^[a-z][a-z0-9_]{0,119}$' THEN RETURN false; END IF;
      ELSE
        RETURN false;
      END IF;
    END IF;

    IF jsonb_typeof(entry.value) IN ('object','array')
      AND NOT ocs_audit_json_value_is_safe(p_event_type,entry.value,p_depth+1) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END
$$;

CREATE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IS NOT NULL
    AND jsonb_typeof(p_changes)='object'
    AND ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
$$;

CREATE FUNCTION ocs_guard_audit_event_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF NOT ocs_audit_changes_are_safe(NEW.event_type,NEW.changes) THEN
    RAISE EXCEPTION 'Audit changes contain a prohibited content field.'
      USING ERRCODE='23514', CONSTRAINT='audit_events_changes_guard';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER audit_events_changes_guard
BEFORE INSERT OR UPDATE OF event_type,changes ON audit_events
FOR EACH ROW EXECUTE FUNCTION ocs_guard_audit_event_changes();

REVOKE ALL ON FUNCTION ocs_audit_json_value_is_safe(text,jsonb,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_guard_audit_event_changes() FROM PUBLIC;

COMMIT;
