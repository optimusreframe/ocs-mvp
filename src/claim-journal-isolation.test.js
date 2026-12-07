import test from 'node:test';
import assert from 'node:assert/strict';
import {createClaimCommandFlow} from './claim-command-flow.js';
import {createClaimCommandJournal,prepareClaimCommand} from './claim-command-journal.js';
import {createClaimUpdateFlow} from './claim-update-flow.js';
import {createClaimUpdateJournal,prepareClaimUpdate} from './claim-update-journal.js';
import {bindStaffClaimCommandClient,staffClaimCommandSession} from './staff-claim-command-session.js';
import {claimId as A,batchId as B,agencyId,membershipId,reviewerId as clientId,deferred} from './staff-import-center-test-fixture.js';

function storageFixture(){
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const context={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}};
 return {map,context,options:{getContext:()=>context,getStorage:()=>storage}};
}
const cmd=(claimId,kind='assign')=>prepareClaimCommand({kind,claimId,clientId,version:3,reopen:false,
 fields:kind==='assign'?{assigneeMembershipId:membershipId}:{transitionKey:'review'}});
const update=claimId=>prepareClaimUpdate({claimId,clientId,version:3,fields:{lossType:'water',lossDate:'2026-02-01',region:'FL'}});
const make=(type,opts)=>type==='update'?createClaimUpdateFlow(opts):createClaimCommandFlow(opts);

for(const old of [true,false])for(const family of ['command','update'])test((old?'V1':'V2')+' pending '+family+' in A never occupies B but blocks both families in A',async()=>{
 const h=storageFixture(),oa={...h.options,claimId:A},ob={...h.options,claimId:B};
 const j=(family==='command'?createClaimCommandJournal:createClaimUpdateJournal)(old?h.options:oa);
 const key=crypto.randomUUID(),base={key,claimId:A,clientId,version:3,digest:'b'.repeat(64)};
 const marker=j.retain(family==='command'?{...base,kind:'assign',reopen:false}:base);
 const originalKey=j.read().storageKey,before=h.map.get(originalKey),writes=[];
 const writer=Object.fromEntries(['assign','transition','update'].map(m=>[m,async claim=>{writes.push([m,claim]);return {id:claim,version:4};}]));
 for(const type of ['assign','transition','update']){
   const flow=make(type,oa);await assert.rejects(flow.write(writer,type==='update'?update(A):cmd(A,type),crypto.randomUUID()));assert.deepEqual(writes,[]);
 }
 for(const type of ['assign','transition','update']){
   const flow=make(type,ob);await flow.write(writer,type==='update'?update(B):cmd(B,type),crypto.randomUUID());
   assert.equal(h.map.get(originalKey),before);
 }
 assert.deepEqual(writes,[['assign',B],['transition',B],['update',B]]);assert.equal(h.map.size,1);
 const flow=make(family,oa),seen=[],client={readCapabilitiesSnapshot:async()=>({role:'adjuster',capabilities:['claims.assign','claims.read','claims.write']})};
 const sdk={readIntent:async(...args)=>{seen.push(args.at(-2));return {...(family==='command'?{kind:'assign',reopen:false}:{}),claimId:A,clientId,version:3,state:'committed',recordId:A};},
   current:async()=>({id:A,clientId,version:4})};
 assert.deepEqual(flow.journal.read().marker,marker);assert.ok(await flow.resolve(client,sdk));assert.deepEqual(seen,[key]);assert.equal(h.map.size,0);
});
test('a global active writer lease survives navigation until its transport settles, including peer flows on B',async()=>{
 const h=storageFixture(),gate=deferred(),started=deferred(),a=createClaimCommandFlow({...h.options,claimId:A});
 const b=createClaimUpdateFlow({...h.options,claimId:B});let writes=0;
 const pending=a.write({assign:async()=>{started.resolve();await gate.promise;throw Error('Lost response');}},cmd(A),crypto.randomUUID());
 await started.promise;a.dispose();const writer={update:async()=>{writes++;return {id:B,version:4};}};
 await assert.rejects(b.write(writer,update(B),crypto.randomUUID()));assert.equal(writes,0);
 gate.resolve();await assert.rejects(pending);await b.write(writer,update(B),crypto.randomUUID());assert.equal(writes,1);assert.equal(h.map.size,1);
});
test('a historical cached client uses each selected record across navigation and preserves the denied original marker',async()=>{
 const h=storageFixture(),calls=[],context={claimCommandOptions:h.options,staffAuthSession:{snapshot:h.context},staffClaimsGeneration:1,staffCapabilitiesVerified:true,
  staffCanAssign:true,staffClaimsCanWrite:true,staffCanReadWorkflow:true,renderStaffAuthGate(){}};
 const raw={assign:async id=>{calls.push(id);if(id===A)throw Error('Lost');return {id,version:4};},update:async id=>{calls.push(id);return {id,version:4};}};
 const client=bindStaffClaimCommandClient(context,raw);context.staffClaimsDetail={id:A,clientId,version:3};const key=crypto.randomUUID();
 await assert.rejects(client.assign(A,3,membershipId,key));const before=[...h.map];
 context.staffClaimsDetail={id:B,clientId,version:3};context.staffClaimsGeneration++;await client.update(B,3,update(B).fields,crypto.randomUUID());
 assert.deepEqual([...h.map],before);assert.deepEqual(calls,[A,B]);context.staffClaimsDetail={id:A,clientId,version:3};
 assert.equal(staffClaimCommandSession(context).flow.journal.read().marker.key,key);
});
for(const family of ['command','update'])test('conflicting or damaged '+family+' slots fail closed in A while a verifiable V1 A leaves B independent',async()=>{
 const h=storageFixture(),oa={...h.options,claimId:A},ob={...h.options,claimId:B};
 const journal=family==='command'?createClaimCommandJournal:createClaimUpdateJournal;
 const a=journal(oa),legacy=journal(h.options),other=journal(ob),entry={key:crypto.randomUUID(),claimId:A,clientId,version:3,digest:'a'.repeat(64),
   ...(family==='command'?{kind:'assign',reopen:false}:{})};
 const original=legacy.retain(entry),v1=legacy.scope().storageKey,v2=a.scope().storageKey;
 const raw=h.map.get(v1),different=JSON.stringify({...original,key:crypto.randomUUID()});
 for(const [old,next,bBlocked] of [[raw,different,false],[raw,'corrupt',false],['corrupt',different,true]]){
   h.map.set(v1,old);h.map.set(v2,next);const bytes=[...h.map];
   assert.ok(a.read().error);assert.equal(a.pending(),true);assert.throws(()=>a.retire(original));assert.throws(()=>a.retain(entry));
   assert.equal(await make(family,oa).resolve({readCapabilitiesSnapshot:()=>assert.fail('must not dispatch')},{}),false);
   assert.equal(other.pending(),bBlocked);assert.deepEqual([...h.map],bytes);
 }
 h.map.set(v1,raw);h.map.set(v2,raw);assert.deepEqual(a.read().marker,original);a.retire(original);assert.equal(h.map.size,0);
});
