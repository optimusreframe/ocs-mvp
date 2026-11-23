BEGIN;

-- Draft retries reconstruct the current authorized draft from its source row.
UPDATE idempotency_records
SET response_body = CASE
  WHEN operation='policy.extraction.apply' THEN jsonb_build_object(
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
  ELSE jsonb_build_object('id',COALESCE(response_body #> '{draft,id}',response_body->'id'))
END
WHERE operation IN ('policy.extraction.create','policy.extraction.update','policy.extraction.submit',
  'policy.extraction.review','policy.extraction.apply')
  AND ((operation='policy.extraction.apply' AND response_body #> '{draft,id}' IS NOT NULL)
    OR (operation<>'policy.extraction.apply' AND COALESCE(response_body #> '{draft,id}',response_body->'id') IS NOT NULL));

COMMIT;
