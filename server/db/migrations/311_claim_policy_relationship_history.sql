BEGIN;

ALTER TABLE claim_relationship_history
  ADD COLUMN claim_id uuid,
  ADD COLUMN previous_policy_id uuid,
  ADD COLUMN next_policy_id uuid;

ALTER TABLE claim_relationship_history
  DROP CONSTRAINT claim_relationship_history_relation_type_check,
  DROP CONSTRAINT claim_relationship_history_source_key_check,
  DROP CONSTRAINT claim_relationship_history_change_kind_check,
  DROP CONSTRAINT claim_relationship_history_check,
  DROP CONSTRAINT claim_relationship_history_check1,
  DROP CONSTRAINT claim_relationship_history_check2;

ALTER TABLE claim_relationship_history
  ADD CONSTRAINT claim_relationship_history_relation_type_check
    CHECK (relation_type IN ('claim_policyholder','claim_policy','email_claim_match','phone_claim_match')),
  ADD CONSTRAINT claim_relationship_history_source_key_check
    CHECK (length(source_key) BETWEEN 1 AND 128),
  ADD CONSTRAINT claim_relationship_history_change_kind_check
    CHECK (change_kind IN ('linked','unlinked','associated','cleared','reassigned')),
  ADD CONSTRAINT claim_relationship_history_source_shape_check
    CHECK (
      (relation_type='claim_policyholder' AND policyholder_id IS NOT NULL AND source_key=policyholder_id::text AND claim_id IS NULL AND previous_policy_id IS NULL AND next_policy_id IS NULL)
      OR (relation_type='claim_policy' AND policyholder_id IS NULL AND claim_id IS NOT NULL AND source_key=COALESCE(next_policy_id,previous_policy_id)::text AND previous_policy_id IS DISTINCT FROM next_policy_id AND previous_claim_id IS NULL AND next_claim_id IS NULL)
      OR (relation_type='email_claim_match' AND policyholder_id IS NULL AND claim_id IS NULL AND previous_policy_id IS NULL AND next_policy_id IS NULL AND source_key ~ '^email-demo-[a-z0-9-]{1,48}$')
      OR (relation_type='phone_claim_match' AND policyholder_id IS NULL AND claim_id IS NULL AND previous_policy_id IS NULL AND next_policy_id IS NULL AND source_key ~ '^phone-demo-[a-z0-9-]{1,48}$')
    ),
  ADD CONSTRAINT claim_relationship_history_claim_transition_check
    CHECK (
      (relation_type='claim_policy' AND previous_claim_id IS NULL AND next_claim_id IS NULL)
      OR (relation_type<>'claim_policy' AND claim_id IS NULL AND previous_claim_id IS DISTINCT FROM next_claim_id)
    ),
  ADD CONSTRAINT claim_relationship_history_policy_transition_check
    CHECK (
      (relation_type='claim_policy' AND change_kind='linked' AND previous_policy_id IS NULL AND next_policy_id IS NOT NULL)
      OR (relation_type='claim_policy' AND change_kind='unlinked' AND previous_policy_id IS NOT NULL AND next_policy_id IS NULL)
      OR (relation_type='claim_policy' AND change_kind='reassigned' AND previous_policy_id IS NOT NULL AND next_policy_id IS NOT NULL)
      OR (relation_type='claim_policyholder' AND change_kind='linked' AND previous_claim_id IS NULL AND next_claim_id IS NOT NULL)
      OR (relation_type='claim_policyholder' AND change_kind='unlinked' AND previous_claim_id IS NOT NULL AND next_claim_id IS NULL)
      OR (relation_type IN ('email_claim_match','phone_claim_match') AND change_kind='associated' AND previous_claim_id IS NULL AND next_claim_id IS NOT NULL)
      OR (relation_type IN ('email_claim_match','phone_claim_match') AND change_kind='cleared' AND previous_claim_id IS NOT NULL AND next_claim_id IS NULL)
      OR (relation_type IN ('email_claim_match','phone_claim_match') AND change_kind='reassigned' AND previous_claim_id IS NOT NULL AND next_claim_id IS NOT NULL)
    );

CREATE INDEX claim_relationship_history_claim_idx
  ON claim_relationship_history(agency_id,claim_id,id DESC)
  WHERE claim_id IS NOT NULL;

CREATE OR REPLACE FUNCTION ocs_capture_claim_relationship_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  history_agency uuid;
  relation text;
  source text;
  old_claim uuid;
  new_claim uuid;
  holder uuid;
  kind text;
  actor uuid;
  policy_claim uuid;
  old_policy uuid;
  new_policy uuid;
BEGIN
  actor := NULLIF(current_setting('ocs.actor_id',true),'')::uuid;
  IF TG_TABLE_NAME='claim_policyholders' THEN
    IF TG_OP='INSERT' THEN
      history_agency:=NEW.agency_id;relation:='claim_policyholder';source:=NEW.policyholder_id::text;new_claim:=NEW.claim_id;holder:=NEW.policyholder_id;kind:='linked';
    ELSE
      history_agency:=OLD.agency_id;relation:='claim_policyholder';source:=OLD.policyholder_id::text;old_claim:=OLD.claim_id;holder:=OLD.policyholder_id;kind:='unlinked';
    END IF;
  ELSIF TG_TABLE_NAME='claims' THEN
    IF TG_OP='INSERT' THEN
      IF NEW.policy_id IS NULL THEN RETURN NEW; END IF;
      history_agency:=NEW.agency_id;policy_claim:=NEW.id;old_policy:=NULL;new_policy:=NEW.policy_id;kind:='linked';
    ELSE
      IF OLD.policy_id IS NOT DISTINCT FROM NEW.policy_id THEN RETURN NEW; END IF;
      history_agency:=NEW.agency_id;policy_claim:=NEW.id;old_policy:=OLD.policy_id;new_policy:=NEW.policy_id;
      kind:=CASE WHEN OLD.policy_id IS NULL THEN 'linked' WHEN NEW.policy_id IS NULL THEN 'unlinked' ELSE 'reassigned' END;
    END IF;
    relation:='claim_policy';source:=COALESCE(new_policy,old_policy)::text;
  ELSIF TG_TABLE_NAME='email_claim_matches' OR TG_TABLE_NAME='phone_claim_matches' THEN
    relation:=CASE WHEN TG_TABLE_NAME='email_claim_matches' THEN 'email_claim_match' ELSE 'phone_claim_match' END;
    IF TG_OP='INSERT' THEN
      IF NEW.claim_id IS NULL THEN RETURN NEW; END IF;
      history_agency:=NEW.agency_id;
      IF TG_TABLE_NAME='email_claim_matches' THEN source:=NEW.source_message_id; ELSE source:=NEW.source_activity_id; END IF;
      new_claim:=NEW.claim_id;kind:='associated';
    ELSE
      IF OLD.claim_id IS NOT DISTINCT FROM NEW.claim_id THEN RETURN NEW; END IF;
      history_agency:=NEW.agency_id;
      IF TG_TABLE_NAME='email_claim_matches' THEN source:=NEW.source_message_id; ELSE source:=NEW.source_activity_id; END IF;
      old_claim:=OLD.claim_id;new_claim:=NEW.claim_id;
      kind:=CASE WHEN OLD.claim_id IS NULL THEN 'associated' WHEN NEW.claim_id IS NULL THEN 'cleared' ELSE 'reassigned' END;
      IF old_claim IS NULL AND new_claim IS NULL THEN RETURN NEW; END IF;
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported relationship history source';
  END IF;
  INSERT INTO public.claim_relationship_history(agency_id,relation_type,source_key,previous_claim_id,next_claim_id,policyholder_id,claim_id,previous_policy_id,next_policy_id,change_kind,changed_by)
  VALUES(history_agency,relation,source,old_claim,new_claim,holder,policy_claim,old_policy,new_policy,kind,actor);
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TRIGGER claims_policy_relationship_history
  AFTER INSERT OR UPDATE OF policy_id ON claims
  FOR EACH ROW EXECUTE FUNCTION ocs_capture_claim_relationship_history();

COMMIT;
