import test from 'node:test';
import assert from 'node:assert/strict';

// Persist and reread this fixture in the same session zone as its historical inventory.
process.env.PGOPTIONS=[process.env.PGOPTIONS,'-c timezone=America/New_York'].filter(Boolean).join(' ');
const {consentFixture}=await import('./document-family-consent-fixture.js');

test('SQL consent terms preserve six UTC digits for inventory observed in New York',async t=>{
  const f=await consentFixture(t);
  assert.equal((await f.workers.query('SHOW TimeZone')).rows[0].TimeZone,'America/New_York');
  const fact=f.context.dispositionInput.inventory.inventory.archiveEvidence.latestFact;
  assert.match(fact.observedAt,/-0[45]:00$/);
  const terms=await f.repo.preview(f.requester,f.selectors);
  assert.ok(terms);
  const expected=(await f.workers.query(`SELECT
    to_char(ts,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') original,
    to_char(ts+$2::int*interval '24 hours','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') blob,
    to_char(ts+$3::int*interval '24 hours','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') metadata
    FROM (SELECT $1::timestamptz AT TIME ZONE 'UTC' ts) observed`,
    [fact.observedAt,f.context.blobPolicy.retentionDays,f.context.metadataPolicy.retentionDays])).rows[0];
  assert.match(expected.original,/\.\d{6}Z$/);
  assert.equal(terms.terminal.observedAt,expected.original);
  assert.equal(terms.retentionStartCandidateAt,expected.original);
  assert.equal(terms.blobEligibleCandidateAt,expected.blob);
  assert.equal(terms.metadataReviewCandidateAt,expected.metadata);
});
