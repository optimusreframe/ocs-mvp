import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [source, authView, approvals] = await Promise.all([
  readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),
  readFile(new URL('./staff-auth-gate-view.js', import.meta.url), 'utf8'),
  readFile(new URL('./staff-welcome-approvals.js', import.meta.url), 'utf8'),
]);

test('staff claim creation reports the Welcome proposal as a draft and explicitly confirms no email was sent', () => {
  const save = source.match(/async function ensureStaffClaimCreateReview\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(save, /onCommitted:async saved/);
  assert.match(save, /Welcome guardado como borrador/);
  assert.match(save, /ningún email enviado/);
  assert.match(save, /staffClaimCreate\.message=state\.uiLanguage==='es'\?'Claim creado · Welcome guardado como borrador · ningún email enviado':'Claim created · Welcome saved as a draft · no email sent'/);
  assert.doesNotMatch(save, /El borrador Welcome quedó en Revisión de propuestas/);
});

test('claim creation provides a direct filtered Welcome review action and returns to claims', () => {
  const save = source.match(/async function ensureStaffClaimCreateReview\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(save, /const welcomeDraftReference=`OCS-\$\{created\.id\.replaceAll\('-',''\)\.slice\(0,8\)\.toUpperCase\(\)\}`/);
  assert.match(save, /staffClaimCreate\.welcomeDraftReference=welcomeDraftReference/);
  assert.match(authView, /button\('Revisar borrador Welcome','primary'/);
  assert.match(authView, /query:context\.staffClaimCreate\.welcomeDraftReference,status:'draft',actionType:'email_draft',returnView:'list'/);
  assert.match(approvals, /initialQuery = ''/);
  assert.match(approvals, /initialStatus = ''/);
  assert.match(approvals, /initialActionType = ''/);
  assert.match(approvals, /let query = String\(initialQuery\)\.slice\(0, 100\)/);
  assert.match(authView, /const returnView=context\.staffAuthGate\._welcomeApprovalsReturnView==='automation-catalog'\?'automation-catalog':context\.staffAuthGate\._welcomeApprovalsReturnView==='list'\?'list':'home'/);
  assert.match(authView, /'Volver a cartera de claims'/);
});

const welcomeSource = (await readFile(new URL('./staff-welcome-template-view.js', import.meta.url), 'utf8')) + (await readFile(new URL('./staff-welcome-template-editor.js', import.meta.url), 'utf8'));

test('agency Welcome templates expose bilingual editing, preserve human review, and never send messages', () => {
  assert.match(source, /subjectEs,bodyEs/);
  assert.match(welcomeSource, /data-staff-welcome-subject-es/);
  assert.match(welcomeSource, /data-staff-welcome-body-es/);
  assert.match(welcomeSource, /Plantillas Welcome ES\/EN guardadas/);
  assert.match(source, /hasta que configures y guardes ambas variantes/);
  assert.match(approvals, /subjectEs: 'Subject · ES'/);
  assert.match(approvals, /\['contentEs', 'Content · ES'/);
  assert.match(approvals, /no se ejecutaron acciones externas/);
  assert.match(approvals, /void mutate\('update',fields\)/);
});
