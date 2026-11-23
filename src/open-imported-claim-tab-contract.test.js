import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const tabs = source.match(/const localClaimDetailTabs=\[([\s\S]*?)\];/)?.[1] ?? '';
const openImportedClaim = source.match(/async function openLocalImportedClaim\(claimId,tab='tasks'\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const visibleKeys = [...tabs.matchAll(/\['([^']+)'/g)].map((entry) => entry[1]);

test('imported-claim navigation only accepts a tab present in the claim dossier', () => {
  assert.deepEqual(visibleKeys, ['tasks', 'documents', 'propertyPolicy', 'mortgages', 'notes', 'activity', 'email', 'phone', 'workflow', 'customFields']);
  assert.match(openImportedClaim, /new Set\(localClaimDetailTabs\.map\(\(\[key\]\)=>key\)\)/);
  assert.match(openImportedClaim, /loadLocalClaimLinkedDetail\(claim\.id,tab\)/);
  assert.doesNotMatch(openImportedClaim, /'calls'|'fields'/);
});

test('imported-claim navigation discards late responses after actor, agency, screen, or request context changes', () => {
  assert.match(source, /import \{ runImportedClaimOpenRequest \} from '\.\/imported-claim-open-scope\.js'/);
  assert.match(openImportedClaim, /sequence:\+\+localImportedClaimOpenSequence/);
  assert.match(openImportedClaim, /customerTab:activeScreen\?\.id==='customer'\?localCustomerWorkspace\.tab:null/);
  assert.match(openImportedClaim, /await runImportedClaimOpenRequest\(\{expected,getCurrent,read:/);
  assert.match(openImportedClaim, /apply:result=>\{const claim=result\.body/);
  assert.match(openImportedClaim, /onError:error=>toast/);
});
