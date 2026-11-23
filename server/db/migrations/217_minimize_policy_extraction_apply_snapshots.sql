BEGIN;

-- Remove claim, property, policy, mortgage, and client projections from legacy
-- apply replay bodies. The API rehydrates current authorized projections by ID.
UPDATE idempotency_records
SET response_body = jsonb_build_object(
  'draft',jsonb_build_object('id',response_body #> '{draft,id}'),
  'applied',(SELECT COALESCE(jsonb_object_agg(entry.key,jsonb_build_object(
    'id',entry.value->'id',
    'created',CASE
      WHEN entry.key='property' THEN entry.value ? 'region'
      WHEN entry.key IN ('policy','mortgage') THEN entry.value ? 'propertyId'
      WHEN entry.key='claim' THEN entry.value ? 'workflowId'
      ELSE false END)), '{}'::jsonb)
    FROM jsonb_each(COALESCE(response_body->'applied','{}'::jsonb)) AS entry
    WHERE entry.value->'id' IS NOT NULL))
WHERE operation='policy.extraction.apply'
  AND response_body #> '{draft,id}' IS NOT NULL;

COMMIT;
