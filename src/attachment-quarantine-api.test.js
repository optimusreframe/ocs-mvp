import test from 'node:test';
import assert from 'node:assert/strict';
import { createAttachmentQuarantineApi } from './attachment-quarantine-api.js';

const policy={version:7};
const record={id:'51111111-1111-4111-8111-111111111111',version:3};

test('quarantine API lists bounded pages through the same-origin Admin adapter',async()=>{
  const calls=[],page={items:[],nextCursor:'signed-cursor',externalServices:false};
  const api=createAttachmentQuarantineApi({assertAdmin:()=>{},request:async(...args)=>{calls.push(args);return {body:page}}});
  assert.deepEqual(await api.list('prior-cursor'),page);
  assert.equal(calls[0][0],'/v1/agency/email-attachment-quarantines?limit=25&cursor=prior-cursor');
  assert.equal(calls[0][1],undefined);
});

test('quarantine adapter reconciles only bounded UUID tombstone batches',async()=>{
  const calls=[],api=createAttachmentQuarantineApi({assertAdmin:()=>{},request:async(...args)=>{calls.push(args);return {body:{items:[],nextCursor:null,externalServices:false}}}});
  const ids=['51111111-1111-4111-8111-111111111111','61111111-1111-4111-8111-111111111111'];
  await api.list(null,{status:'deleted_local',ids});
  assert.equal(calls[0][0],`/v1/agency/email-attachment-quarantines?limit=100&status=deleted_local&ids=${ids.join('%2C')}`);
  await assert.rejects(api.list(null,{status:'classification_draft',ids}),/solo se admite/);
  await assert.rejects(api.list(null,{status:'deleted_local',ids:[ids[0],ids[0]]}),/UUID únicos/);
  await assert.rejects(api.list(null,{status:'deleted_local',ids:['invalid']}),/UUID únicos/);
  assert.equal(calls.length,1,'invalid reconciliation filters issue no request');
});

test('quarantine create rechecks the policy version and uses an idempotency key',async()=>{
  const calls=[],created={id:record.id,status:'quarantine_pending_simulation',externalServices:false,containsFileBytes:false};
  const api=createAttachmentQuarantineApi({assertAdmin:()=>{},makeIdempotencyKey:scope=>`${scope}-stable-key`,request:async(...args)=>{calls.push(args);return {body:created}}});
  assert.deepEqual(await api.create({fileName:'policy-demo.pdf'},policy),created);
  assert.equal(calls[0][0],'/v1/agency/email-attachment-quarantines');
  assert.equal(calls[0][1].method,'POST');assert.equal(calls[0][1].headers['if-match'],'"7"');assert.equal(calls[0][1].headers['idempotency-key'],'attachment-create-stable-key');
  assert.deepEqual(JSON.parse(calls[0][1].body),{fileName:'policy-demo.pdf'});
  await assert.rejects(api.create({},null),/Recarga la política/);
  assert.equal(calls.length,1,'invalid policy state does not issue a write');
});

test('quarantine transitions use the record version, encoded ID and a retry key',async()=>{
  const calls=[],updated={...record,status:'scanner_clean_simulated',version:4,externalServices:false,containsFileBytes:false};
  const api=createAttachmentQuarantineApi({assertAdmin:()=>{},makeIdempotencyKey:scope=>`${scope}-stable-key`,request:async(...args)=>{calls.push(args);return {body:updated}}});
  assert.deepEqual(await api.transition({...record,id:'quarantine/demo'},{type:'simulate_scan',outcome:'clean'}),updated);
  assert.equal(calls[0][0],'/v1/agency/email-attachment-quarantines/quarantine%2Fdemo/transitions');
  assert.equal(calls[0][1].headers['if-match'],'"3"');assert.equal(calls[0][1].headers['idempotency-key'],'attachment-transition-stable-key');
  assert.deepEqual(JSON.parse(calls[0][1].body),{type:'simulate_scan',outcome:'clean'});
  await assert.rejects(api.transition(null,{}),/Actualiza el registro/);
  assert.equal(calls.length,1,'invalid record state does not issue a transition');
});

test('quarantine API authorization gate runs before every request',async()=>{
  let calls=0;const api=createAttachmentQuarantineApi({assertAdmin:()=>{throw new Error('admin required')},request:async()=>{calls++}});
  await assert.rejects(api.list(),/admin required/);await assert.rejects(api.create({},policy),/admin required/);await assert.rejects(api.transition(record,{type:'delete'}),/admin required/);
  assert.equal(calls,0);
});
