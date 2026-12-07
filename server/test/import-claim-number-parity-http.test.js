import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { importReadFixture, syntheticImportMapping, syntheticImportRows } from './staff-import-center-api-fixture.js';
import { admin } from './staff-shared-view-api-fixture.js';

test('Import preview matches the tenant claim number index for Unicode, punctuation and an absent number', async t => {
  const f = await importReadFixture(t, {recordCount: 2, draftCount: 0});
  const numbers = ['Faß1', '---'];
  for (const [index, row] of f.applied.rows.entries()) {
    const changed = await admin.query('UPDATE claims SET claim_number=$3 WHERE agency_id=$1 AND claim_number=$2',
      [f.h.agency, row.claimNumber, numbers[index]]);
    assert.equal(changed.rowCount, 1);
  }

  // Independent reads keep within-file duplicates separate from matches already in the database.
  for (const [number, status] of [
    ['fa-1', 'existing_match'], ['FASS1', 'new_candidate'],
    ['***', 'existing_match'], ['', 'invalid'], ['Faß1', 'existing_match'],
  ]) {
    const [row] = syntheticImportRows(randomUUID());
    row.claimNumber = number;
    const response = await f.produce('POST', 'preview', {source: 'ClaimWizard', mapping: syntheticImportMapping, rows:[row]});
    assert.equal(response.status, 200);
    assert.equal(response.body.rows[0].status, status, number);
  }
});
