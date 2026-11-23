import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const claimCreateView = readFileSync(new URL('./staff-claim-create-view.js', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('./staff-claim-create-fields.js', import.meta.url), 'utf8');
const propertyRelationship = source.match(/async function createStaffClaimCreateRelationship\(kind,form\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const claimCreateRenderer = claimCreateView.match(/export function renderStaffClaimCreateSection\(context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const mortgageLoader = source.match(/async function loadStaffClaimCreateMortgages\(propertyId\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const mortgageCreate = source.match(/async function createStaffClaimCreateMortgage\(form\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const mortgageRenderer = source.match(/function renderStaffClaimCreateMortgageSection\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';

test('claim onboarding reads the current agency mortgage policy and fails closed', () => {
  assert.match(source, /client\.accessPolicy\(\).*?mortgageVisible=staffAuthSession\.snapshot\.selectedAgency\?\.role==='agency_admin'\|\|accessPolicy\.mortgageVisibility==='visible'/);
  assert.match(claimCreateRenderer, /if\(staffClaimCreate\.mortgageVisible\)[\s\S]*?mortgageLenderName/);
  assert.match(claimCreateRenderer, /Mortgage está oculto por la política de acceso de la agencia/);
});

test('manual property intake uses separate reviewed Property and Mortgage steps and retains the original optional preparation fields', () => {
  assert.match(propertyRelationship,/host.startProperty\(fields\)/);
  assert.doesNotMatch(propertyRelationship,/client\.createProperty|client\.createMortgage/);
  const shared=readFileSync(new URL('./staff-claim-related-preparation.js',import.meta.url),'utf8');
  assert.match(shared,/normalizeClaimCreateMortgage/);
  assert.match(shared,/createStaffClientAssetController/);
  assert.match(shared,/Optional Mortgage fields are still unsent/);
  assert.match(claimCreateRenderer,/restoreClaimCreateRelationshipForm\(form,staffClaimCreate\.relationshipDrafts\?\.property\)/);
});

test('existing properties load and create mortgages through a separate non-nested form control', () => {
  assert.match(mortgageLoader, /client\.readMortgages\(propertyId/);
  assert.match(mortgageLoader, /request===staffClaimCreate\.mortgageRequest/);
  assert.match(mortgageCreate, /host\.startMortgage\(propertyId,fields\)/);
  assert.match(mortgageRenderer, /document\.createElement\('div'\)/);
  assert.doesNotMatch(mortgageRenderer, /document\.createElement\('form'\)/);
  assert.match(mortgageRenderer, /No hay Mortgage activo registrado/);
  assert.match(claimCreateRenderer,/renderStaffClaimCreateFields\(/);
  assert.match(claimCreateView, /propertySelect\.addEventListener\('change',[\s\S]*?loadStaffClaimCreateMortgages\(propertySelect\.value\)/);
});

test('claim-create cleanup invalidates pending mortgage loads and starts the next session with fresh request state', () => {
  const reset = source.match(/function resetStaffClaimCreate\(\)\{([^\n]*)/)?.[1] ?? '';
  assert.match(reset, /mortgageRequest\+\+/);
  assert.match(reset, /mortgageRequest:staffClaimCreate\.mortgageRequest/);
  assert.match(source, /async function openStaffClaimCreate\(\)[\s\S]{0,1600}mortgageRequest:staffClaimCreate\.mortgageRequest\+1/);
});
