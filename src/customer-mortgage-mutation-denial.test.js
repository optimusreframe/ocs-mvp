import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('mortgage mutation authorization failures carry status and invalidate stale projections', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  for (const name of ['submitLocalMortgage', 'archiveLocalMortgage', 'deleteLocalMortgage']) {
    const handler = source.match(new RegExp(`async function ${name}\\([\\s\\S]*?(?=\\n(?:async )?function )`))?.[0] ?? '';
    assert.match(handler, /error\.status=response\.status/);
    assert.match(handler, /handleLocalMortgageMutationDenied\(error,context\)/);
  }
  const redaction = source.match(/function clearLocalMortgageProjectionAfterDeniedAccess\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(redaction, /invalidateRequestContext\(localMortgageRequestContext\)/);
  assert.match(redaction, /localCustomerTabRequestVersions\.set/);
  assert.match(redaction, /redactCustomerMortgageMutationState/);
  assert.match(redaction, /localCustomerWorkspace\.data\.mortgages=null/);
  const denial = source.match(/function handleLocalMortgageMutationDenied\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(denial, /error\.status===403/);
  assert.match(denial, /localMortgageMutationIdentityCurrent\(context\)/);
  assert.match(denial, /las hipotecas de solo lectura siguen disponibles/);
  assert.match(denial, /error\.status===401/);
  assert.match(denial, /error\.status===404/);
  assert.match(source, /function localMortgageMutationIdentityCurrent\(context\)/);
  assert.match(source, /if\(!localCustomerTabAllowed\('mortgages'\)\)clearLocalMortgageProjectionAfterDeniedAccess\(403/);
});

test('a denied client mortgage-list read also clears the linked-property mortgage projection', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const loader = source.slice(source.indexOf('async function loadLocalCustomerTab('), source.indexOf('const customerIntakeRecord='));
  assert.match(loader, /if\(tab==='mortgages'\)clearLocalMortgageProjectionAfterDeniedAccess\(error\.status,error\.message\);redactCustomerTabState\(localCustomerWorkspace,tab,error\.message\)/);
  const clear = source.match(/function clearLocalMortgageProjectionAfterDeniedAccess\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(clear, /invalidateRequestContext\(localMortgageRequestContext\)/);
  assert.match(clear, /localMortgageItems=mortgageState\.items/);
  assert.match(clear, /localMortgageNextCursor=mortgageState\.nextCursor/);
  assert.match(clear, /localCustomerTabRequestVersions\.set\(requestKey/);
});
