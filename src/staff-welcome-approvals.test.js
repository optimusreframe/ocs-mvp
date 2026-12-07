import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [view, client, styles, authView, server, dedicatedEntry, dedicatedAdapter] = await Promise.all([
  readFile(new URL('./staff-welcome-approvals.js', import.meta.url), 'utf8'),
  readFile(new URL('./staff-claims-workspace.js', import.meta.url), 'utf8'),
  readFile(new URL('./full-demo.css', import.meta.url), 'utf8'),
  readFile(new URL('./staff-auth-gate-view.js', import.meta.url), 'utf8'),
  readFile(new URL('../server/app.js', import.meta.url), 'utf8'),
  readFile(new URL('./staff-entry.js', import.meta.url), 'utf8'),
  readFile(new URL('./staff-entry-welcome-approvals.js', import.meta.url), 'utf8'),
]);

test('authenticated agency home opens the tenant proposal queue', () => {
  assert.match(authView, /button\('Cola de propuestas'/);
  assert.match(authView, /context\.staffClaimsView='welcome-approvals'/);
  assert.match(authView, /createStaffWelcomeApprovals\(\{client/);
  assert.match(authView, /context\.staffAuthGate\._welcomeApprovals\.mount\(mount\)/);
});

test('dedicated Staff opens only the current agency Claim-scoped Welcome category', () => {
  assert.match(dedicatedEntry, /welcomeApprovalRead=snapshot\.role===selectedAgency\.role&&snapshot\.capabilities\.includes\('approvals\.read'\)\s*&&snapshot\.capabilities\.includes\('claims\.read'\)/);
  assert.match(dedicatedEntry, /dataset\.staffWelcomeApprovalsOpen=''/);
  assert.match(dedicatedAdapter, /fixedActionType: 'email_draft'/);
  assert.match(dedicatedAdapter, /capabilities\.capabilities\.includes\('approvals\.read'\)/);
  assert.match(dedicatedAdapter, /capabilities\.capabilities\.includes\('claims\.read'\)/);
  assert.match(view, /fixedActionType\|\|actionType/);
  assert.match(view, /!caps\.capabilities\.includes\('approvals\.read'\)\|\|\(fixedActionType==='email_draft'&&!caps\.capabilities\.includes\('claims\.read'\)\)/);
  assert.match(view, /fixedActionType&&\(row\.actionType!==fixedActionType\|\|typeof row\.claimId!=='string'\|\|!row\.claimId\)/);
  assert.match(view, /proposalScope\.dataset\.approvalProposalId=selected\.id/);
  assert.match(view, /claimScope\.dataset\.approvalClaimId=selected\.claimId/);
  assert.match(dedicatedEntry, /query: '', status: 'draft'/);
});

test('proposal queue supports type and status filters, search, pagination, loading, and retry', () => {
  assert.match(view, /client\.listApprovals\(\{ status, actionType:fixedActionType\|\|actionType, q: query, cursor:/);
  assert.match(view, /Filtrar por estado/);
  assert.match(view, /Filtrar por tipo/);
  assert.match(view, /Título/);
  assert.match(view, /Resumen/);
  assert.match(view, /client_claim_intake: \[\['candidateDisplayName'/);
  assert.match(view, /email_classification: \[\['subject'/);
  assert.match(view, /sms_draft: \[\['content'/);
  assert.match(view, /workflow_change: \[\['details'/);
  assert.match(view, /const intake = selected\.actionType === 'client_claim_intake'/);
  assert.match(view, /Object\.fromEntries\(Object\.entries\(previewInputs\)/);
  for (const type of ['email_draft', 'email_classification', 'client_claim_intake', 'sms_draft', 'call_note', 'document_generation', 'portal_update', 'ai_proposal', 'payment_proposal', 'signature_packet', 'workflow_change']) assert.ok(view.includes(`['${type}'`), `missing ${type}`);
  assert.match(view, /Siguiente/); assert.match(view, /Anterior/); assert.match(view, /aria-busy/); assert.match(view, /Reintentar/);
});

test('review and decisions are permission gated and explicitly have no external side effects', () => {
  assert.match(view, /capabilities\.has\('approvals\.write'\)/);
  assert.match(view, /capabilities\.has\('approvals\.decide'\)/);
  assert.match(view, /createStaffApprovalReviewWriter/);
  assert.match(view, /mutate\('update',fields\)/); assert.match(view, /mutate\('submit'\)/); assert.match(view, /mutate\('decision',\{decision:'approve'/);
  assert.match(view, /mutate\('cancel'\)/);
  assert.match(view, /mutate\('applyTask',fields\)/);
  assert.match(view, /selected\.status!=='approved'/);
  assert.match(view, /selected\.preview\.actionScope!=='internalTask'/);
  assert.match(view, /approvalSourceMutationAllowed\(selected\)/);
  assert.match(view, /Confirmar cancelación/);
  assert.match(view, /cancelConfirmId === selected\.id/);
  assert.match(view, /aria-labelledby', confirmationTitle\.id/);
  assert.match(view, /no envía emails\/SMS, no firma, no paga, no llama ni ejecuta integraciones/);
  assert.doesNotMatch(view, /apply-client-claim-intake|\/send|payment\.capture|signature\.send/);
  assert.match(client, /query\.set\('actionType', actionType\)/);
  assert.match(client, /'if-match': `"\$\{version\}"`/);
  assert.match(client, /'idempotency-key': idempotencyKey/);
  assert.match(server, /AND \(\$12::text IS NULL OR action_type=\$12\)/);
  assert.match(server, /request\.query\.actionType\?\?null,request\.query\.q\?\.trim\(\)\|\|null/);
});

test('type editors expose only bounded proposal fields and partial writes preserve immutable server metadata', () => {
  assert.match(view, /PREVIEW_FIELDS = Object\.freeze/);
  assert.match(view, /client_claim_intake: \[\['candidateDisplayName'/);
  assert.doesNotMatch(view, /recipientEmail|sourceMessageId|candidateEmail|candidatePhone|paymentAmount|actionScope: \[\[/);
  assert.match(server, /Object\.hasOwn\(request\.body\.preview,'sourceMessageId'\)/);
  assert.match(server, /\{\.\.\.\(current\.preview\?\?\{\}\),\.\.\.request\.body\.preview/);
  assert.match(server, /automationMetadataKeys\.map\(key=>\[key,current\.preview\[key\]\]\)/);
});

test('proposal queue stays readable on desktop and mobile', () => {
  assert.match(styles, /\.ocs-staff-auth-card:has\(\.ocs-staff-approval-layout\)\{width:min\(960px,100%\)\}/);
  assert.match(styles, /\.ocs-staff-approval-layout\{display:grid;grid-template-columns:minmax\(220px,\.75fr\) minmax\(0,1\.4fr\);gap:14px/);
  assert.match(styles, /@media\(max-width:700px\).*?\.ocs-staff-approval-layout\{grid-template-columns:1fr\}/s);
});

test('proposal titles and summaries are marked as user content and excluded from automatic translation', () => {
  assert.match(view, /heading\.dataset\.portalTranslate = 'off'/);
  assert.match(view, /if \(item\.summary\) summary\.dataset\.portalTranslate = 'off'/);
  assert.match(view, /detailTitle\.dataset\.portalTranslate = 'off'/);
  assert.match(view, /details\.dataset\.portalTranslate = 'off'/);
});
