import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { canAccessClaimDetail, claimDetailReadCapabilities } from './claim-detail-permissions.js';
import { claimDetailResponseBelongsToClaim } from './claim-detail-response-scope.js';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const loader = source.match(/async function loadLocalClaimLinkedDetail\(claimId,tab,append=false\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const renderer = source.match(/function renderLocalClaimLinkedDetails\(claim\)\{[\s\S]*?\nfunction createLocalClaimLinkedForm/)?.[0] ?? '';
const claimId = 'claim-demo-a';
const propertyId = 'property-demo-a';

test('claim mortgage tab requires clients.read and visible mortgage policy', () => {
  assert.deepEqual(claimDetailReadCapabilities('mortgages'), ['clients.read']);
  const has = (capability) => capability === 'clients.read';
  assert.equal(canAccessClaimDetail('mortgages', has, { mortgageVisibility: 'visible' }), true);
  assert.equal(canAccessClaimDetail('mortgages', has, { mortgageVisibility: 'hidden' }), false);
  assert.equal(canAccessClaimDetail('mortgages', has, null), false);
});

test('manual claim intake can manage the selected property mortgage without losing the claim draft', () => {
  assert.match(source, /dataset\.localClaimManageMortgage=''/);
  assert.match(source, /La hipoteca se registra en la propiedad y aparecerá en la pestaña Hipotecas del claim/);
  assert.match(source, /const claimManageMortgage=event\.target\.closest\?\.\('\[data-local-claim-manage-mortgage\]'\)/);
  assert.match(source, /find\(item=>item\.id===propertyId&&item\.status==='active'\)/);
  assert.match(source, /localCustomerWorkspace\.editing\.selectedPropertyId=propertyId;localMortgagePropertyId=propertyId;[\s\S]*?localCustomerWorkspace\.tab='mortgages'/);
  assert.match(source, /if\(localCustomerWorkspace\.editing\?\.kind==='claims'&&localCustomerWorkspace\.editing\.id==='new'\)captureLocalClaimCreateForm/);
  assert.match(source, /dataset\.localClaimUploadPolicy=''/, 'the alternate Upload Policy path remains available');
});

test('claim mortgage projection accepts only mortgages for the selected claim property', () => {
  const page = { items: [{ id: 'mortgage-a', propertyId, lenderName: 'Synthetic Lender' }], nextCursor: null };
  assert.equal(claimDetailResponseBelongsToClaim('mortgages', page, claimId, propertyId), true);
  assert.equal(claimDetailResponseBelongsToClaim('mortgages', page, claimId, 'property-demo-b'), false);
  assert.equal(claimDetailResponseBelongsToClaim('mortgages', { items: [{ id: 'mortgage-a' }], nextCursor: null }, claimId, propertyId), false);
  assert.equal(claimDetailResponseBelongsToClaim('mortgages', { items: [], nextCursor: null }, claimId, propertyId), true);
});

test('claim dossier loads the property-scoped mortgage endpoint and renders a read-only financial summary', () => {
  assert.match(source, /\['mortgages','Hipotecas'\]/);
  assert.match(loader, /mortgages:claimRecord\?\.propertyId\?`\/v1\/properties\/\$\{encodeURIComponent\(claimRecord\.propertyId\)\}\/mortgages\?status=active&limit=100`/);
  assert.match(loader, /claimDetailResponseBelongsToClaim\(tab,result\.body,claimId,claimRecord\?\.propertyId\)/);
  assert.match(renderer, /detail\.tab==='mortgages'[\s\S]*?item\.lenderName[\s\S]*?item\.loanStatus[\s\S]*?item\.escrowStatus/);
  assert.match(renderer, /Hipotecas vinculadas a esta propiedad[\s\S]*?solo se muestran datos autorizados/i);
});
