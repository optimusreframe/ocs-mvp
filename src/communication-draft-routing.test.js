import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const demo=readFileSync(resolve(root,'src/full-demo.js'),'utf8');

test('browser-local communication drafts remain available in approval center when API queue is unavailable',()=>{
  assert.match(demo,/makeRecordPanel\('email', 'Borradores y etiquetas locales', communicationsForActiveAgency\(\), 'communication'/);
  assert.match(demo,/makeRecordPanel\('approvals', 'Borradores de demo para aprobar', communicationsForActiveAgency\(\), 'communication'/);
  assert.match(demo,/screenId === 'approvals' && kind === 'communication'/);
  assert.match(demo,/Borradores ficticios del navegador\. Aprobar solo actualiza el estado local; no envía email, SMS ni llamadas\./);
  assert.match(demo,/child===localDrafts\)\{child\.hidden=false;continue\}/);
});

test('local approval and cancellation update communication status without external delivery',()=>{
  assert.match(demo,/item\.status = verb === 'approve' \? 'Aprobado · no enviado externamente' : 'Cancelado · no enviado'/);
  assert.match(demo,/toast\(verb === 'approve' \? 'Aprobado · no enviado externamente' : 'Borrador cancelado · no enviado'\)/);
});

test('email Request review persists a local draft and opens the local approval center',()=>{
  assert.match(demo,/const emailReview=event\.target\.closest\?\.\('#email \[data-action="send-email"\]'\)/);
  assert.match(demo,/status:'Borrador local',createdAt:now\(\),updatedAt:now\(\)/);
  assert.match(demo,/Borrador guardado en Aprobaciones locales · no se envió ningún email/);
  assert.match(demo,/window\.go\?\.\('approvals'\)/);
});

test('email claim matching falls back only to synthetic browser claims after a transport failure',()=>{
  assert.match(demo,/const localApiUnavailable=!error\.status\|\|\(error\.status>=500&&error\.status<=599\);const canUseSyntheticEmailClaims=localApiUnavailable&&\['Admin','Adjuster','Assistant'\]\.includes\(role\)&&state\.claims\.length>0/);
  assert.match(demo,/body\.dataset\.emailMatchLocalOnly='true'/);
  assert.match(demo,/API local no disponible\. \$\{claims\.length\} claim\(s\) ficticio\(s\) de este navegador · la asociación permanecerá solo en localStorage demo y no representa acceso API/);
  assert.match(demo,/return state\.emailMatches\?\.\[emailId\]\|\|''/);
  assert.match(demo,/if\(body\.dataset\.emailMatchLocalOnly==='true'\)\{if\(!setLocalCommunicationDemoMatch\('email',emailId,selectedClaimId\)\)/);
  assert.match(demo,/localStorage demo · Gmail desconectado/);
});

test('phone Request review saves a local communication draft after API unavailability without sending SMS',()=>{
  assert.match(demo,/catch\(error\)\{if\(!error\.status\|\|\(error\.status>=500&&error\.status<=599\)\)\{const record=saveLocalDemoCommunication\(\{id:makeId\('MSG'\),title,contact:recipientLabel,channel:phone\?'SMS':'Email',relatedClaim:phone\?phoneMatchFor/);
  assert.match(demo,/Borrador local enviado a revisión: \$\{record\.title\}/);
  assert.match(demo,/Borrador guardado solo en localStorage demo · \$\{phone\?'Vonage':'Gmail'\} desconectado; no enviado/);
  assert.match(demo,/window\.go\?\.\('approvals',button\)/);
});
