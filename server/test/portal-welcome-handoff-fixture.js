/** Local Welcome author/reviewer handoff using the original editor and SDKs. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPortalStaffCookieFixture } from './portal-staff-cookie-fixture.js';
import { readStaffWelcomeTemplate, captureWelcomeTemplateField, saveStaffWelcomeTemplateEditor } from '../../src/staff-welcome-template-editor.js';

export async function createPortalWelcomeHandoff({ admin, agencyId, clientId, holderId, sourceClaimId, upstream, publicOrigin }) {
  const author = await createPortalStaffCookieFixture({ admin, agencyId, upstream, publicOrigin });
  let reviewer;
  const close = async () => { await reviewer?.close(); await author.close(); };
  try {
    const other = (await admin.query("SELECT user_id FROM memberships WHERE agency_id=$1 AND role='agency_admin' AND status='active' AND user_id<>$2 ORDER BY id LIMIT 1", [agencyId, author.principalId])).rows[0];
    assert.ok(other, 'Independent synthetic administrator exists');
    reviewer = await createPortalStaffCookieFixture({ admin, agencyId, upstream, publicOrigin, principalId: other.user_id });
    assert.notEqual(reviewer.principalId, author.principalId);
    const owner = { snapshot: {}, agencyId, actorId: author.membershipId, role: 'agency_admin', demoRole: 'Admin', current: () => true };
    const state = { welcomeTemplate: null, welcomeCanWrite: false, welcomeLoading: false, welcomeSaving: false, welcomeRetry: null };
    const options = { state, owner, client: author.sdk, request: author.request, nonce: randomUUID, retryable: error => !Number.isInteger(error.status) || error.status >= 500 };
    assert.equal(await readStaffWelcomeTemplate(options), true);
    const initialTemplateVersion = state.welcomeTemplate.version;
    const template = { subject: 'T2318 Welcome {{claim_number}}', body: 'T2318 original EN {{policyholder_name}} / {{agency_name}} / {{claim_number}}', subjectEs: 'T2318 Bienvenida {{claim_number}}', bodyEs: 'T2318 original ES {{policyholder_name}} / {{agency_name}} / {{claim_number}}' };
    for (const [key, value] of Object.entries(template)) assert.equal(captureWelcomeTemplateField(state, owner, key, value), true);
    assert.equal(await saveStaffWelcomeTemplateEditor(options), true);
    assert.equal(state.welcomeTemplate.version, initialTemplateVersion + 1);
    const context = (await admin.query('SELECT property_id FROM claims WHERE agency_id=$1 AND id=$2', [agencyId, sourceClaimId])).rows[0];
    const fields = { clientId, propertyId: context.property_id, policyholderIds: [holderId], lossType: 'water', lossDate: '2026-11-19', region: 'FL' };
    const createKey = randomUUID();
    const claim = await author.sdk.createClaim(fields, createKey);
    const replay = await author.sdk.createClaim(fields, createKey);
    assert.equal(replay.id, claim.id);
    const reference = 'OCS-' + claim.id.replaceAll('-', '').slice(0, 8).toUpperCase();
    const approvals = await author.sdk.listWelcomeApprovals({ q: reference });
    const matches = approvals.items.filter(item => item.claimId === claim.id);
    assert.equal(matches.length, 1);
    const draft = await author.sdk.readApproval(matches[0].id);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.preview.subject, 'T2318 Welcome ' + reference);
    assert.equal(draft.preview.subjectEs, 'T2318 Bienvenida ' + reference);
    assert.ok(draft.preview.content.includes(reference) && !draft.preview.content.includes('{{'));
    assert.ok(draft.preview.contentEs.includes(reference) && !draft.preview.contentEs.includes('{{'));
    assert.equal(draft.preview.ctaPath, '/#portal');
    const copy = { subject: 'T2318 reviewed English Welcome', content: '<strong>T2318 reviewed English literal</strong>\n' + reference, subjectEs: 'T2318 bienvenida revisada', contentEs: '<strong>T2318 texto español literal</strong>\n' + reference };
    const reviseAndSubmit = async () => {
      const revised = await author.sdk.updateWelcomeApproval(draft.id, draft.version, { preview: copy }, randomUUID());
      const pending = await author.sdk.submitWelcomeApproval(draft.id, revised.version, randomUUID());
      await assert.rejects(author.sdk.decideWelcomeApproval(draft.id, pending.version, 'approve', '', randomUUID()), error => error.status === 409);
      assert.equal((await author.sdk.readApproval(draft.id)).status, 'pending');
      return pending;
    };
    const approve = async pending => {
      const key = randomUUID();
      const approved = await reviewer.sdk.decideWelcomeApproval(draft.id, pending.version, 'approve', 'T2318 independent synthetic review', key);
      const decisionReplay = await reviewer.sdk.decideWelcomeApproval(draft.id, pending.version, 'approve', 'T2318 independent synthetic review', key);
      assert.equal(decisionReplay.id, approved.id);
      assert.equal(decisionReplay.version, approved.version);
      assert.equal(approved.status, 'approved');
      return approved;
    };
    const reviseFutureTemplate = async () => {
      for (const key of Object.keys(template)) assert.equal(captureWelcomeTemplateField(state, owner, key, 'T2318 future template ' + key), true);
      assert.equal(await saveStaffWelcomeTemplateEditor(options), true);
      assert.equal(state.welcomeTemplate.version, initialTemplateVersion + 2);
      const saved = await author.sdk.readApproval(draft.id);
      for (const [key, value] of Object.entries(copy)) assert.equal(saved.preview[key], value);
    };
    return { claim, reference, draft, copy, author, reviewer, reviseAndSubmit, approve, reviseFutureTemplate, close };
  } catch (error) { await close(); throw error; }
}
