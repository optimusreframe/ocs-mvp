BEGIN;

CREATE OR REPLACE FUNCTION ocs_audit_json_value_is_safe(p_event_type text,p_value jsonb,p_depth integer DEFAULT 0)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  entry record;
  nested jsonb;
  normalized_key text;
  object_key_count integer;
BEGIN
  IF p_depth>8 THEN RETURN false; END IF;
  IF jsonb_typeof(p_value)='array' THEN
    IF jsonb_array_length(p_value)>100 THEN RETURN false; END IF;
    FOR nested IN SELECT value FROM jsonb_array_elements(p_value) LOOP
      IF NOT ocs_audit_json_value_is_safe(p_event_type,nested,p_depth+1) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  END IF;
  IF jsonb_typeof(p_value)='object' THEN
    SELECT count(*) INTO object_key_count FROM jsonb_object_keys(p_value);
    IF object_key_count>100 THEN RETURN false; END IF;
  END IF;
  IF jsonb_typeof(p_value)='string' AND char_length(p_value #>> '{}')>500 THEN RETURN false; END IF;
  IF jsonb_typeof(p_value)<>'object' THEN RETURN true; END IF;

  FOR entry IN SELECT key,value FROM jsonb_each(p_value) LOOP
    normalized_key := regexp_replace(lower(entry.key),'[^a-z0-9]','','g');
    IF jsonb_typeof(entry.value)='string' AND char_length(entry.value #>> '{}')>500 THEN RETURN false; END IF;
    IF normalized_key LIKE ANY (ARRAY[
      '%accountnumber%','%address%','%birthdate%','%cardnumber%','%claimnumber%','%creditcard%',
      '%dateofbirth%','%email%','%loanaccount%','%mortgageaccount%','%name%','%phone%',
      '%policynumber%','%routingnumber%','%socialsecurity%','%ssn%','%taxid%'
    ]::text[]) THEN RETURN false; END IF;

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

COMMIT;
