import test from 'node:test';
import assert from 'node:assert/strict';
import { clearStaffMortgageProjections, createStaffMortgageContext, staffMortgageContextIsCurrent } from './staff-mortgage-context.js';

const ids = {
  claimId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  clientId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  agencyId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  propertyId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
};
const auth = {mode:"workspace",selectedAgency:{agencyId:ids.agencyId,membershipId:"synthetic-member",role:"adjuster"}};
const state = (overrides = {}) => ({ ...ids, auth, capabilitiesVerified:true, clientGeneration:1, recordsGeneration:1, claimGeneration: 7, mortgageVisibility: 'visible', propertyIds: [ids.propertyId], ...overrides });

test('staff mortgage context is tied to claim, client, agency, property, generation, and visibility', () => {
  const context = createStaffMortgageContext(state(), ids.propertyId);
  assert.ok(context);
  assert.equal(staffMortgageContextIsCurrent(context, state()), true);
  for (const changed of [
    state({ claimId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' }),
    state({ clientId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' }),
    state({ agencyId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' }),
    state({ claimGeneration: 8 }),
    state({ auth: {...auth} }),
    state({ capabilitiesVerified:false }),
    state({ clientGeneration:2 }),
    state({ recordsGeneration:2 }),
    state({ mortgageVisibility: 'hidden' }),
    state({ propertyIds: [] }),
  ]) assert.equal(staffMortgageContextIsCurrent(context, changed), false);
  assert.equal(createStaffMortgageContext(state({ mortgageVisibility: 'hidden' }), ids.propertyId), null);
  assert.equal(createStaffMortgageContext(state(), 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'), null);
});

test('a denied mortgage read removes every cached property projection and open lender form', () => {
  const reason = 'No se pudo verificar el permiso hipotecario; los datos se ocultaron.';
  const cleared = clearStaffMortgageProjections({
    [ids.propertyId]: { items: [{ id: 'mortgage-a', lenderName: 'Synthetic Lender A' }], form: { lenderName: 'Synthetic Lender A' }, nextCursor: 'cursor-a', loading: true },
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee': { items: [{ id: 'mortgage-b', lenderName: 'Synthetic Lender B' }], form: null },
  }, [ids.propertyId, 'ffffffff-ffff-4fff-8fff-ffffffffffff'], reason);

  assert.deepEqual(Object.keys(cleared).sort(), [ids.propertyId, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'ffffffff-ffff-4fff-8fff-ffffffffffff'].sort());
  for (const record of Object.values(cleared)) {
    assert.deepEqual(record.items, []);
    assert.equal(record.form, null);
    assert.equal(record.nextCursor, null);
    assert.equal(record.loading, false);
    assert.equal(record.saving, false);
    assert.equal(record.error, reason);
  }
  assert.equal(JSON.stringify(cleared).includes('Synthetic Lender'), false);
});
