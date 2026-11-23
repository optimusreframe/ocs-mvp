import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const relationshipBody = source.match(/async function createStaffClaimCreateRelationship\(kind,form\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const claimBody = source.match(/async function saveStaffClaimCreation\(form\)\{([\s\S]*?)\n\}/)?.[1] ?? '';

test('Policyholder preparation rechecks fresh write capabilities and ownership after awaited authority before dispatch', async()=>{
 const {relatedFixture}=await import('./staff-claim-related-test-fixture.js');
 for(const change of ['permission','snapshot']){
  const f=relatedFixture();f.setCaps(['clients.read','clients.write','claims.write']);
  let writes=0;f.api.clientPolicyholders=()=>({write:async()=>{writes++}});
  const h=f.make();f.hooks.caps=()=>{if(change==='permission')f.setCaps(['clients.read','clients.write']);else f.replace()};
  assert.equal(await h.startPolicyholder({displayName:'Synthetic Policyholder'}),false);assert.equal(writes,0);assert.equal(h.writer.state.form,null);h.dispose();
 }
 assert.match(relationshipBody,/host.startPolicyholder\(fields\)/);
 assert.doesNotMatch(relationshipBody,/createPolicyholder|prepareClaimCreateRelationshipRetry|relationshipSaving=true/);
});

test('legacy Claim submit delegates to the shared current-authority review instead of writing directly', () => {
  assert.match(claimBody,/ensureStaffClaimCreateReview/);
  assert.match(claimBody,/if\(!host\?\.current\(\)\)return/);
  assert.match(claimBody,/host.start\(staffClaimCreate.values\)/);
  assert.doesNotMatch(claimBody,/client.createClaim|prepareClaimCreateRetry/);
});

test('the reviewed entrypoint binds snapshot role generation Client and list before and after loading its module', () => {
 const ensure=source.match(/async function ensureStaffClaimCreateReview\(\)\{([\s\S]*?)\n\}/)?.[1]??'';
 assert.match(ensure,/staffAuthSession.snapshot===snapshot&&state.roleDemo===role&&generation===staffClaimCreate.generation&&clientId===staffClaimCreate.clientId&&staffClaimCreate.open&&staffClaimsView==='list'/);
 assert.match(ensure,/await staffClaimsClientForSession\(\);if\(!current\(\)\)return null/);
 assert.match(ensure,/import\('\.\/staff-claim-create-review.js'\);if\(!current\(\)\)return null/);
 assert.match(ensure,/if\(!current\(\)\)\{host.dispose\(\);return null\}/);
});
