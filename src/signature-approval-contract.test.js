import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = fullDemoShellHtml;
const demo = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const api = readFileSync(new URL('../server/app.js', import.meta.url), 'utf8');

test('signature proposal CTA opens the persisted human-review workflow', () => {
  assert.match(html, /data-action="new-signature"[^>]*>＋ Prepare signature proposal/);
  assert.match(demo, /#signatures \[data-action="new-signature"\]/);
  assert.match(demo, /localApprovals\.newActionType='signature_packet'/);
  assert.match(demo, /localCustomerRequest\('\/v1\/approvals'/);
});

test('signature demo does not present resettable browser state as immutable audit evidence', () => {
  const start = html.indexOf('<section id="signatures"');
  const end = html.indexOf('</section>', start);
  const screen = html.slice(start, end);
  assert.match(screen, /<span>Activity record<\/span><b>Demo only · local and resettable<\/b>/);
  assert.doesNotMatch(screen, /Immutable events enabled/);
  assert.match(screen, /they do not verify identity, capture a legal signature, or create a signed file/);
});

test('demo signer intent requires typed name and explicit consent and stores no signer-entered text', async () => {
  const start = html.indexOf('<section id="signatures"');
  const end = html.indexOf('</section>', start);
  const screen = html.slice(start, end);
  const detail = await readFileSync(new URL('./signature-packet-detail-view.js', import.meta.url), 'utf8');
  const contract = await readFileSync(new URL('./signature-packet-demo.js', import.meta.url), 'utf8');
  assert.match(screen, /Registrar intención de Luis · demo/);
  assert.match(detail, /nameInput\.name = 'signerName'/);
  assert.match(detail, /consentInput\.name = 'consent'/);
  assert.match(detail, /validateIntent\(\{ stage, signerName: nameInput\.value, consent: consentInput\.checked, language \}\)/);
  assert.match(contract, /normalizedName !== expectedName/);
  assert.match(contract, /commitSignatureDemoIntent\(\{state,screen,stage,intent,intents:demoIntents,id:makeId\('SIGINTENT'\),recordedAt:now\(\),language:state\.uiLanguage,save,render,toast,logActivity,scopeKey\}\)/);
  assert.match(contract, /mode: 'local_demo_intent', consent: true, recordedAt/);
  assert.doesNotMatch(demo, /signerName:nameInput|signerName:values\.get/);
  assert.match(screen, /they do not verify identity, capture a legal signature/);
  assert.match(contract, /activateSignatureDemoScope\(state,scopeKey,save\)/);
  assert.match(contract, /scopeKey !== state\?\.signatureDemoActiveScope/);
  assert.match(contract, /signaturePacketDemoStage = 0[\s\S]*?signatureDemoIntents = \[\]/);
  assert.match(contract, /commitSignatureDemoIntent/);
});

test('signature proposal form and API exclude recipient contact and delivery content', () => {
  assert.match(demo, /data-signature-document/);
  assert.match(demo, /signaturePolicyholders/);
  assert.match(demo, /documentId:String\(values\.get\('documentId'\)\|\|''\)/);
  assert.match(demo, /No se invita a firmantes, no se capturan firmas y no tiene efecto legal/);
  assert.match(api, /A signature proposal requires one eligible claim document, a policyholder, and an agency signer/);
  assert.match(api, /Signature proposals accept only a claim document reference and ordered authorized signer identities/);
  assert.match(api, /content_version AS version/);
  assert.match(api, /active or eligible/);
  assert.match(api, /SELECT id,role FROM memberships WHERE agency_id=\$1 AND id=\$2 AND status='active' FOR SHARE/);
});

test('signature proposal agency signers are tenant and claim-region scoped, not hardcoded demo IDs', () => {
  assert.match(demo, /\/v1\/claims\/\$\{encodeURIComponent\(claimId\)\}\/signature-assignees/);
  assert.match(demo, /data-signature-agency-signer/);
  assert.match(demo, /signatureAssignees\.some\(member=>member\.membershipId===signer\)/);
  assert.doesNotMatch(demo, /membershipByActor=\{'admin-a':/);
  assert.match(api, /adjuster_licenses WHERE agency_id=\$1 AND membership_id=\$2 AND region=\$3 AND status='active' AND valid_from<=CURRENT_DATE AND expires_at>=CURRENT_DATE FOR SHARE/);
});

test('approved signature proposals expose only the local immutable packet preparation flow', () => {
  const migration = readFileSync(new URL('../server/db/migrations/350_signature_packet_demo_preparation.sql', import.meta.url), 'utf8');
  assert.match(migration, /UNIQUE \(agency_id,approval_id\)/);
  assert.match(migration, /GRANT SELECT,INSERT ON public\.signature_packets TO ocs_app/);
  assert.match(api, /app\.post\('\/v1\/approvals\/:approvalId\/apply-signature-packet'/);
  assert.match(api, /app\.get\('\/v1\/signature-packets\/:packetId'/);
  assert.match(demo, /data-prepare-approved-signature-packet/);
  assert.match(demo, /data-open-prepared-signature-packet/);
  assert.match(demo, /No se enviarán invitaciones, no se capturará una firma y no tiene efecto legal/);
  assert.match(api, /legalEffect:false,externalServices:false/);
  const applyStart=api.indexOf("app.post('/v1/approvals/:approvalId/apply-signature-packet'");
  const applyEnd=api.indexOf("app.post('/v1/approvals/:approvalId/apply-client-claim-intake'",applyStart);
  const applyRoute=api.slice(applyStart,applyEnd);
  assert.ok(applyStart>=0&&applyEnd>applyStart,'packet application route is bounded');
  assert.ok(applyRoute.indexOf('resolveSignaturePacketPreview')<applyRoute.indexOf('INSERT INTO signature_packets'),'signer and document eligibility is rechecked before packet insertion');
});
