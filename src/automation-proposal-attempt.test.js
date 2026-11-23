import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareAutomationProposalAttempt,automationProposalRequestFingerprint,readAutomationProposalAttempts,saveAutomationProposalAttempts,executeAutomationProposalAttempt,MAX_AUTOMATION_PROPOSAL_ATTEMPTS} from './automation-proposal-attempt.js';
import {clearAutomationContextState} from './automation-actor-state.js';
const rule={id:'41111111-1111-4111-8111-111111111111',version:1},id='91111111-1111-4111-8111-111111111111',key='91111111-1111-4111-8111-222222222222';
const proposal={deduplicationKey:'synthetic-original-proposal'},event={eventId:'task-created:'+id,eventType:'task.created',data:{taskId:id,parentType:'agency',priority:'normal',status:'open'}};
const item={id,version:2,status:'pending',preview:{automationRuleId:rule.id,automationRuleVersion:1},title:'Synthetic renamed authorized result'};
const make=extra=>prepareAutomationProposalAttempt({rule,proposal,event,actor:'admin-a',context:'agency-a|admin-a',makeId:()=>key,...extra});
const storage=()=>{const values=new Map();return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),values};};
test('proposal attempt fingerprint equals the canonical server request and excludes the key',async()=>{
 const a=await make();const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
 const expected=createHash('sha256').update(canonical({method:'POST',route:'/v1/agency/automation-rules/:ruleId/proposals',params:{ruleId:rule.id},ifMatch:'"1"',body:{...event,proposalKey:proposal.deduplicationKey}})).digest('hex');assert.equal(a.requestFingerprint,expected);assert.ok(Object.isFrozen(a));assert.ok(Object.isFrozen(a.init.headers));assert.equal(await automationProposalRequestFingerprint(rule,{...a.init,headers:{...a.init.headers,'idempotency-key':'another-key'}}),expected);
});
test('saved references never retain event payload title proposalKey or source IDs and reload binds only the exact same preview to the same key',async()=>{
 const a=await make(),s=storage();saveAutomationProposalAttempts(s,{[a.requestFingerprint]:{...a,result:item}});const serialized=[...s.values.values()][0];for(const forbidden of ['task-created','parentType',id,'Synthetic renamed','synthetic-original-proposal','"body"','"event"'])assert.ok(!serialized.includes(forbidden),forbidden);
 const restored=readAutomationProposalAttempts(s,a.context,a.actor);const entry=restored[a.requestFingerprint];assert.equal(entry.init,undefined);assert.equal(entry.idempotencyKey,key);
 const rebound=await make({existing:restored,makeId:()=>assert.fail('Do not regenerate the saved key')});assert.equal(rebound.init.body,a.init.body);assert.equal(rebound.idempotencyKey,key);
 const changed=await make({existing:restored,event:{...event,eventId:'different-event'},makeId:()=> '91111111-1111-4111-8111-333333333333'});assert.notEqual(changed.requestFingerprint,a.requestFingerprint);assert.notEqual(changed.idempotencyKey,key);
});
test('lost response after commit resolves a renamed outdated current outcome without another creation POST',async()=>{
 const a=await make();let committed=false,creates=0,reads=0;
 const result=await executeAutomationProposalAttempt({attempt:a,request:async(url,init,actor)=>{assert.equal(actor,a.actor);if(url.endsWith('/resolve')){reads++;return {status:200,body:committed?{state:'found',approval:{...item,taskSource:{state:'outdated'}}}:{state:'unknown',approval:null}};}creates++;committed=true;throw new Error('Synthetic response loss after commit');}});
 assert.equal(result.kind,'found');assert.equal(result.item.title,item.title);assert.equal(creates,1);assert.equal(reads,2);
});
test('loss before commit keeps the same frozen body/key and unknown never claims no write happened',async()=>{
 const a=await make(),posts=[];const request=async(url,init)=>{if(url.endsWith('/resolve'))return {status:200,body:{state:'unknown',approval:null}};posts.push(init);if(posts.length===1)throw new Error('Synthetic disconnected before commit');return {status:201,body:item};};
 assert.equal((await executeAutomationProposalAttempt({attempt:a,request})).kind,'uncertain');assert.equal((await executeAutomationProposalAttempt({attempt:a,request})).kind,'found');assert.equal(posts.length,2);assert.equal(posts[0],posts[1]);assert.equal(posts[0].headers['idempotency-key'],key);
});
test('reloaded references and explicit lookup mode never send a creation request',async()=>{
 const a=await make(),s=storage();saveAutomationProposalAttempts(s,{[a.requestFingerprint]:a});const restored=readAutomationProposalAttempts(s,a.context,a.actor)[a.requestFingerprint];
 let calls=0;for(const attempt of [restored,a]){const r=await executeAutomationProposalAttempt({attempt,resolveOnly:attempt===a,request:async url=>{assert.ok(url.endsWith('/resolve'));calls++;return {status:200,body:{state:'unknown',approval:null}}}});assert.equal(r.kind,'unknown')};assert.equal(calls,2);
});
test('found outcomes precede writing and do not assume draft status or a current source',async()=>{
 const a=await make();for(const status of ['draft','pending','approved','rejected','cancelled']){
  const r=await executeAutomationProposalAttempt({attempt:a,request:async url=>{assert.ok(url.endsWith('/resolve'));return {status:200,body:{state:'found',approval:{...item,status}}}}});assert.equal(r.kind,'found');assert.equal(r.item.status,status);
 }
});
test('resolver denial malformed body mismatch or unverified result never becomes a creation attempt',async()=>{
 const a=await make();for(const body of [{state:'unknown',approval:item},{state:'found',approval:{...item,preview:{...item.preview,automationRuleId:id}}},{state:'found',approval:null}]){
  let creates=0;const r=await executeAutomationProposalAttempt({attempt:a,request:async url=>{if(!url.endsWith('/resolve'))creates++;return {status:200,body}}});assert.equal(r.kind,'uncertain');assert.equal(creates,0);assert.equal(r.item,undefined);
 }
 for(const status of [403,404,409,503]){const r=await executeAutomationProposalAttempt({attempt:a,request:async url=>{assert.ok(url.endsWith('/resolve'));throw Object.assign(new Error('Synthetic denied/unavailable lookup'),{status})}});assert.equal(r.kind,'uncertain');assert.equal(r.status,status)}
});
test('context changes fence responses after lookup and after potentially committed creation',async()=>{
 const a=await make();let current=true,calls=0;const r=await executeAutomationProposalAttempt({attempt:a,isCurrent:()=>current,request:async url=>{calls++;if(url.endsWith('/resolve'))return {status:200,body:{state:'unknown',approval:null}};current=false;return {status:201,body:item}}});assert.equal(r.kind,'stale');assert.equal(r.mayHaveCommitted,true);assert.equal(calls,2);
 const workspace={context:a.context,proposalAttempts:{[a.requestFingerprint]:a},proposalAttemptContext:a.context};clearAutomationContextState(workspace,'different-actor');assert.deepEqual(workspace.proposalAttempts,{});assert.equal(workspace.proposalAttemptContext,'');
});
test('attempt storage is bounded fail-closed and isolates other actor contexts without destroying them',async()=>{
 const a=await make(),s=storage();saveAutomationProposalAttempts(s,{[a.requestFingerprint]:a});assert.deepEqual(readAutomationProposalAttempts(s,'another-context','assistant-a'),{});assert.equal(readAutomationProposalAttempts(s,a.context,a.actor)[a.requestFingerprint].idempotencyKey,key);
 const tooMany=Object.fromEntries(Array.from({length:MAX_AUTOMATION_PROPOSAL_ATTEMPTS+1},(_,i)=>[i,a]));assert.throws(()=>saveAutomationProposalAttempts(s,tooMany));
 assert.throws(()=>saveAutomationProposalAttempts({setItem:()=>{throw new Error('Synthetic quota error')}},{[a.requestFingerprint]:a}));
 assert.throws(()=>readAutomationProposalAttempts({getItem:()=>JSON.stringify([{...a,ruleId:'https://external.invalid'}])},a.context,a.actor));
});

test('temporary permission context changes preserve the key but restore only lookup metadata in the current fence',async()=>{
 const a=await make({owner:'agency-a|admin-a'}),s=storage();saveAutomationProposalAttempts(s,{[a.requestFingerprint]:a});
 const denied=readAutomationProposalAttempts(s,'caps-revoked',a.actor,a.owner)[a.requestFingerprint];assert.equal(denied.idempotencyKey,a.idempotencyKey);assert.equal(denied.context,'caps-revoked');assert.equal(denied.init,undefined);
 let creates=0;const result=await executeAutomationProposalAttempt({attempt:denied,request:async url=>{if(!url.endsWith('/resolve'))creates++;return {status:200,body:{state:'unknown',approval:null}}}});assert.equal(result.kind,'unknown');assert.equal(creates,0);
 const restored=readAutomationProposalAttempts(s,'caps-restored',a.actor,a.owner);const rebound=await make({context:'caps-restored',owner:a.owner,existing:restored,makeId:()=>assert.fail('Preserve key across permissions')});assert.equal(rebound.idempotencyKey,a.idempotencyKey);
});
test('saving or forgetting one owner never erases another actor or agency partition',async()=>{
 const a=await make(),b=await make({actor:'adjuster-a',owner:'agency-b|adjuster-a',context:'caps-b',makeId:()=> '91111111-1111-4111-8111-333333333333'}),s=storage();saveAutomationProposalAttempts(s,{a});saveAutomationProposalAttempts(s,{b});
 assert.equal(readAutomationProposalAttempts(s,a.context,a.actor)[a.requestFingerprint].idempotencyKey,a.idempotencyKey);assert.equal(readAutomationProposalAttempts(s,b.context,b.actor,b.owner)[b.requestFingerprint].idempotencyKey,b.idempotencyKey);
 assert.deepEqual(readAutomationProposalAttempts(s,'wrong-context',b.actor,'wrong-owner'),{});saveAutomationProposalAttempts(s,{}, {actor:b.actor,owner:b.owner});assert.deepEqual(readAutomationProposalAttempts(s,b.context,b.actor,b.owner),{});assert.equal(readAutomationProposalAttempts(s,a.context,a.actor)[a.requestFingerprint].idempotencyKey,a.idempotencyKey);
});
test('global owner partitions stay bounded without eviction and legacy references remain readable',async()=>{
 const a=await make(),s=storage();const legacy={...a};delete legacy.owner;s.setItem('ocs.automation-proposal-attempts.v1',JSON.stringify([legacy]));assert.equal(readAutomationProposalAttempts(s,a.context,a.actor,'stable-owner')[a.requestFingerprint].idempotencyKey,a.idempotencyKey);assert.equal(readAutomationProposalAttempts(s,'permissions-now-changed',a.actor,'stable-owner')[a.requestFingerprint].idempotencyKey,a.idempotencyKey);
 for(let i=1;i<MAX_AUTOMATION_PROPOSAL_ATTEMPTS;i++){const b=await make({actor:'actor-'+i});saveAutomationProposalAttempts(s,{b});}
 assert.throws(()=>saveAutomationProposalAttempts(s,{a:{...a,actor:'overflow'}}));assert.equal(readAutomationProposalAttempts(s,a.context,a.actor,'stable-owner')[a.requestFingerprint].idempotencyKey,a.idempotencyKey);
 assert.throws(()=>saveAutomationProposalAttempts(s,{}));
});

test('migrating one legacy owner preserves other legacy identities for their own exact context',async()=>{
 const a=await make(),b=await make({actor:'adjuster-a',context:'legacy-b-permissions'}),s=storage();const legacyA={...a},legacyB={...b};delete legacyA.owner;delete legacyB.owner;s.setItem('ocs.automation-proposal-attempts.v1',JSON.stringify([legacyA,legacyB]));
 const currentA=readAutomationProposalAttempts(s,a.context,a.actor,'stable-a');assert.ok(currentA[a.requestFingerprint]);saveAutomationProposalAttempts(s,currentA,{actor:a.actor,owner:'stable-a'});
 const currentB=readAutomationProposalAttempts(s,b.context,b.actor,'stable-b');assert.equal(currentB[b.requestFingerprint].idempotencyKey,b.idempotencyKey);assert.equal(readAutomationProposalAttempts(s,'b-after-refresh',b.actor,'stable-b')[b.requestFingerprint].idempotencyKey,b.idempotencyKey);
});
