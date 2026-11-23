import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { claimPublicationRecipientsBelongToClaim } from './claim-detail-response-scope.js';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const api = await readFile(new URL('../server/app.js', import.meta.url), 'utf8');
const loader = source.match(/async function loadLocalClaimPublicationPolicyholders\(claim\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const publish = source.match(/async function saveLocalClaimDocumentPublication\(form\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const claimId = 'claim-demo-a';
const clientId = 'client-demo-a';
const holder = { id: 'policyholder-demo-a', clientId, displayName: 'Synthetic Holder', status: 'active' };
const claim = { id: claimId, clientId, policyholderIds: [holder.id] };

test('publication recipients are validated against current claim links and client', () => {
  assert.equal(claimPublicationRecipientsBelongToClaim({ items: [holder] }, claim), true);
  assert.equal(claimPublicationRecipientsBelongToClaim({ items: [{ ...holder, id: 'policyholder-demo-b' }] }, claim), false);
  assert.equal(claimPublicationRecipientsBelongToClaim({ items: [{ ...holder, clientId: 'client-demo-b' }] }, claim), false);
  assert.equal(claimPublicationRecipientsBelongToClaim({ items: [{ ...holder, status: 'deleted' }] }, claim), false);
  assert.equal(claimPublicationRecipientsBelongToClaim({ items: [holder, holder] }, claim), false);
  assert.equal(claimPublicationRecipientsBelongToClaim({ items: [] }, claim), true);
});

test('recipient loader refreshes claim links and uses the claim-scoped publisher route', () => {
  assert.match(loader, /`\/v1\/claims\/\$\{encodeURIComponent\(claimId\)\}`/);
  assert.match(loader, /Object\.assign\(claim,latestClaim\.body\)/);
  assert.match(loader, /`\/v1\/claims\/\$\{encodeURIComponent\(claimId\)\}\/policyholders`/);
  assert.match(loader, /claimPublicationRecipientsBelongToClaim\(result\.body,latestClaim\.body\)/);
  assert.match(loader, /person\.status==='active'/);
  assert.doesNotMatch(loader, /\/v1\/clients\/\$\{encodeURIComponent\(claim\.clientId\)\}\/policyholders/);
});

test('publisher recipient route is tenant, claim and role scoped without requiring claim mutation', () => {
  const route = api.match(/app\.get\('\/v1\/claims\/:claimId\/policyholders'[\s\S]*?\n  \}\);/)?.[0] ?? '';
  assert.match(route, /requirePermission\(request,reply,'documents\.publish'\)/);
  assert.match(route, /requirePermission\(request,reply,'documents\.read'\)/);
  assert.match(route, /lockClaimReadScopeForDocumentDownload\(db,request\.actor,request\.params\.claimId\)/);
  assert.match(route, /ph\.client_id=cph\.client_id|ph\.client_id=\$3/);
  assert.match(route, /ph\.status IN \('active','archived'\)/);
  assert.doesNotMatch(route, /requirePermission\(request,reply,'claims\.write'\)/);
});

test('stale link rejection refreshes the claim, recipient list, and document list before retry', () => {
  assert.match(publish, /error\.status===412\|\|error\.status===422&&visibility==='customer'/);
  assert.match(publish, /detail\.publicationPolicyholders=undefined/);
  assert.match(publish, /loadLocalClaimLinkedDetail\(claimId,'documents'\)/);
  assert.match(publish, /loadLocalClaimPublicationPolicyholders\(currentClaim\)/);
  assert.match(publish, /El vínculo o el estado del destinatario cambió/);
});
