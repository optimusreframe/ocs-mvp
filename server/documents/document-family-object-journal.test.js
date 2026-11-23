import assert from 'node:assert/strict';import test from 'node:test';
import{createDocumentFamilyObjectJournal as create,verifyDocumentFamilyObjectIntent as verify}from'./document-family-object-journal.js';
const id=n=>'a2236000-1111-4111-8111-'+String(n).padStart(12,'0'),agency=id(1),intent=id(2),reservation=id(3),consume=id(4),event=id(5),at='2026-11-18T00:00:00.123456Z',key=agency+'/'+id(6)+'/'+'a'.repeat(64)+'.quarantine';
const receipt=()=>({intentId:intent,storageKey:key,objectVersion:'test-v1',contentSha256:'a'.repeat(64),byteSize:37,deleted:true,receiptId:'synthetic-receipt',deletedAt:at});
function row(kind='prepared'){const e=kind==='prepared'?null:{id:event,kind,ordinal:kind==='attempt_started'?1:kind==='ambiguous'?2:3,receipt:kind==='receipt_observed'?receipt():null,recordedAt:at};return{kind:'ocs-document-family-object-intent-v1',private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,storageReceiptTrust:'worker_reported',id:intent,agencyId:agency,reservationId:reservation,consumeEventId:consume,storageResourceId:'objects:synthetic-journal',storageKey:key,objectVersion:'test-v1',contentSha256:'a'.repeat(64),byteSize:37,workerActorId:'00000000-0000-4000-8000-000000000019',recordedAt:at,state:kind,lastEvent:e,commandEvent:structuredClone(e)};}
function pool(value,hook=()=>{}){const queries=[],released=[];return{queries,released,async connect(){await hook('CONNECT');return{async query(sql,args){queries.push({sql,args});await hook(sql,args);return{rows:sql.startsWith('SELECT app_')?[{value}]:[]};},release(discard){released.push(discard);}};}};}
const command=kind=>kind==='prepare'?{intentId:intent,reservationId:reservation,consumeEventId:consume,storageKey:key}:kind==='journal'?{reservationId:reservation,consumeEventId:consume}:kind==='read'?{intentId:intent,eventId:null}:kind==='receipt'?{intentId:intent,eventId:event,receipt:receipt()}:{intentId:intent,eventId:event};
const repo=p=>create({pool:p,agencyId:agency,current:()=>true}),code=c=>e=>e.code==='DOCUMENT_FAMILY_OBJECT_JOURNAL_'+c&&!e.message.includes('PRIVATE')&&!e.cause;
test('six scoped operations bind tenant/worker with closed commands and report no deletion authority',async()=>{
 for(const kind of['prepare','read','start','ambiguous','receipt','journal']){const state=kind==='start'?'attempt_started':kind==='receipt'?'receipt_observed':kind==='ambiguous'?'ambiguous':'prepared';let value=row(state);if(kind==='journal')value={kind:'ocs-document-family-object-journal-v1',private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,agencyId:agency,reservationId:reservation,consumeEventId:consume,items:[value]};const p=pool(value),out=await repo(p)[kind](command(kind));assert.equal(out.executionAllowed,false);assert.equal(out.physicalDeletionVerified,false);assert.ok(Object.isFrozen(out));assert.equal(p.queries.at(-1).sql,'COMMIT');assert.ok(p.queries.some(q=>q.sql==='SET LOCAL ROLE ocs_document_blob_retention_worker'));assert.equal(p.queries.filter(q=>q.sql.startsWith('SELECT app_')).length,1);assert.deepEqual(p.released,[false]);}
});
test('provider UTC fractions normalize to UTC6 without changing receipt microseconds or source aliases',async()=>{
 for(const [raw,expected]of[['2026-11-18T00:00:00Z','2026-11-18T00:00:00.000000Z'],['2026-11-18T00:00:00.123Z','2026-11-18T00:00:00.123000Z'],['2026-11-18T00:00:00.123456+00:00',at]]){const v=row('receipt_observed');v.lastEvent.receipt.deletedAt=expected;v.commandEvent.receipt.deletedAt=expected;const p=pool(v),c=command('receipt');c.receipt.deletedAt=raw;const out=await repo(p).receipt(c);assert.equal(out.commandEvent.receipt.deletedAt,expected);assert.equal(JSON.parse(p.queries.find(q=>q.sql.startsWith('SELECT app_receipt')).args[3]).deletedAt,expected);c.receipt.receiptId='changed';assert.equal(out.commandEvent.receipt.receiptId,'synthetic-receipt');}
});
test('original start receipt and later terminal observation are separate and cannot be forged or reordered',()=>{
 const v=row('receipt_observed');v.commandEvent={id:id(9),kind:'attempt_started',ordinal:1,receipt:null,recordedAt:at};const out=verify(v,{agencyId:agency,intentId:intent,eventId:id(9)});assert.equal(out.commandEvent.kind,'attempt_started');assert.equal(out.state,'receipt_observed');
 for(const mutate of[x=>x.commandEvent.ordinal=4,x=>x.lastEvent.ordinal=1,x=>x.lastEvent.receipt.intentId=id(99),x=>x.physicalDeletionVerified=true,x=>x.executionAllowed=true,x=>x.storageReceiptTrust='provider_verified',x=>x.commandEvent.id=event]){const x=structuredClone(v);mutate(x);assert.throws(()=>verify(x,{agencyId:agency,intentId:intent,eventId:id(9)}),code('INVALID'));}
});
test('missing is null, and journal order/uniqueness/scope/command selectors are strictly verified',async()=>{
 for(const kind of['read','journal','prepare'])assert.equal(await repo(pool(null))[kind](command(kind)),null);
 const item=row(),base={kind:'ocs-document-family-object-journal-v1',private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,agencyId:agency,reservationId:reservation,consumeEventId:consume,items:[item]};
 for(const value of[{...base,items:[item,structuredClone(item)]},{...base,consumeEventId:id(99)},{...base,items:[{...item,reservationId:id(99)}]},{...base,metadataErasureAllowed:true}])await assert.rejects(repo(pool(value)).journal(command('journal')),code('INVALID'));
 await assert.rejects(repo(pool({...row(),storageKey:'other'})).prepare(command('prepare')),code('INVALID'));
});
test('capture rejects authority/getters/symbols/hidden fields/invalid receipts before pool IO',async()=>{
 const p=pool(row());let invoked=0;const getter=Object.defineProperty(command('prepare'),'intentId',{enumerable:true,get(){invoked++;return intent;}});
 for(const c of[getter,{...command('prepare'),actorId:id(99)},{...command('prepare'),agencyId:agency},{...command('prepare'),[Symbol()]:1},Object.defineProperty(command('prepare'),'hidden',{value:1}),{...command('prepare'),signal:{}}])await assert.rejects(repo(p).prepare(c),code('INVALID'));
 for(const change of[{deleted:false},{deletedAt:'2026-02-30T00:00:00Z'},{deletedAt:'2026-11-18T00:00:00.1234567Z'},{intentId:id(99)},{byteSize:0},{receiptId:'../escape'},{extra:'PRIVATE'}])await assert.rejects(repo(p).receipt({...command('receipt'),receipt:{...receipt(),...change}}),code('INVALID'));
 assert.equal(invoked,0);assert.equal(p.queries.length,0);
});
test('selectors and receipt are captured before awaiting connection and immutable receipts remain independent',async()=>{
 const c=command('receipt'),v=row('receipt_observed'),p=pool(v,sql=>{if(sql==='CONNECT'){c.intentId=id(99);c.receipt.receiptId='changed';}}),out=await repo(p).receipt(c);assert.equal(out.id,intent);assert.equal(out.commandEvent.receipt.receiptId,'synthetic-receipt');assert.equal(p.queries.find(q=>q.sql.startsWith('SELECT app_receipt')).args[1],intent);
});
test('mutation must return its original exact command receipt, never just later state',async()=>{
 for(const v of[{...row('attempt_started'),commandEvent:null},{...row('attempt_started'),commandEvent:{...row('attempt_started').commandEvent,id:id(99)}},row('ambiguous')])await assert.rejects(repo(pool(v)).start(command('start')),code('INVALID'));
});
test('retirement/abort before query and after COMMIT discard results without retry',async()=>{
 const p=pool(row()),controller=new AbortController();controller.abort();await assert.rejects(repo(p).prepare({...command('prepare'),signal:controller.signal}),code('ABORTED'));assert.equal(p.queries.length,0);
 for(const phase of['query','commit']){let active=true;const q=pool(row(),sql=>{if(phase==='query'?sql.startsWith('SELECT app_'):sql==='COMMIT')active=false;});await assert.rejects(create({pool:q,agencyId:agency,current:()=>active}).prepare(command('prepare')),code('CONTEXT_CHANGED'));assert.equal(q.queries.filter(q=>q.sql.startsWith('SELECT app_')).length,1);}
});
test('unconfirmed COMMIT plus rollback failure discards client; raw error/cause and retry never escape',async()=>{
 const p=pool(row(),sql=>{if(['COMMIT','ROLLBACK'].includes(sql))throw Error('PRIVATE failure');});await assert.rejects(repo(p).prepare(command('prepare')),code('UNAVAILABLE'));assert.deepEqual(p.released,[true]);assert.equal(p.queries.filter(q=>q.sql.startsWith('SELECT app_')).length,1);
});
test('SQL failures are closed typed outcomes and provider-like spoofed properties expose no raw detail',async()=>{
 for(const [native,expected]of[['42501','FORBIDDEN'],['23505','CONFLICT'],['40001','CONTEXT_CHANGED'],['55000','BUSY_OR_TERMINAL'],['54000','TOO_LARGE'],['DOCUMENT_FAMILY_OBJECT_JOURNAL_INVALID','UNAVAILABLE']]){const p=pool(row(),sql=>{if(sql.startsWith('SELECT app_'))throw Object.assign(Error('PRIVATE'),{code:native});});await assert.rejects(repo(p).prepare(command('prepare')),code(expected));}
});
