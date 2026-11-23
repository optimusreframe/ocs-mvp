import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Customer 360 mutation denials redact stale dossier state or refresh write capabilities', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const helper = source.match(/async function handleLocalCustomerMutationDenied\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(helper, /readAccessDenied\(error\)/);
  assert.match(helper, /error\.status===401\|\|error\.status===404/);
  assert.match(helper, /redactLocalCustomerDossierAfterDeniedRead/);
  assert.match(helper, /refreshLocalActiveCapabilitiesAfterDenial/);
  assert.match(helper, /claimDetail\.form='';localCustomerWorkspace\.claimDetail\.editItem=null/);

  for (const name of ['saveLocalCustomerEntity', 'saveLocalCustomerProfile', 'archiveLocalCustomerEntity', 'deleteLocalCustomerProperty', 'deleteLocalCustomerPolicy', 'saveLocalClaimLinkedForm', 'archiveLocalClaimLinkedItem']) {
    const handler = source.match(new RegExp(`async function ${name}\\([\\s\\S]*?(?=\\n(?:async )?function )`))?.[0] ?? '';
    assert.ok(handler.includes('handleLocalCustomerMutationDenied('), `${name} handles authorization denials`);
  }
});
