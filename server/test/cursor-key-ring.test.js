import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { loadCursorSigningKeyRing, parseCursorSigningKeyRing } from '../cursor-key-ring.js';

test('cursor key ring is optional and absent configuration keeps ephemeral behavior available',()=>{
  assert.equal(parseCursorSigningKeyRing(undefined),null);
  assert.equal(loadCursorSigningKeyRing({}),null);
});

test('cursor key ring decodes synthetic active and previous keys without logging material',()=>{
  const active=randomBytes(32);const previous=randomBytes(48);
  const result=parseCursorSigningKeyRing(JSON.stringify({activeKeyId:'active-2026',keys:{'active-2026':active.toString('base64url'),'previous-2026':previous.toString('base64url')}}));
  assert.equal(result.activeKeyId,'active-2026');
  assert.deepEqual(result.keys['active-2026'],active);
  assert.deepEqual(result.keys['previous-2026'],previous);
});

test('cursor key ring rejects malformed JSON, weak keys, missing active keys, and noncanonical encoding',()=>{
  const invalid=[
    '{',
    JSON.stringify({activeKeyId:'current',keys:{current:randomBytes(24).toString('base64url')}}),
    JSON.stringify({activeKeyId:'missing',keys:{current:randomBytes(32).toString('base64url')}}),
    JSON.stringify({activeKeyId:'current',keys:{current:'A'.repeat(42)}}),
    JSON.stringify({activeKeyId:'current',keys:{current:randomBytes(32).toString('base64')},extra:true}),
    JSON.stringify({activeKeyId:'bad.id',keys:{'bad.id':randomBytes(32).toString('base64url')}}),
  ];
  for(const serialized of invalid)assert.throws(()=>parseCursorSigningKeyRing(serialized),/OCS_CURSOR_SIGNING_KEY_RING/);
});

test('cursor key ring bounds retained key versions to eight',()=>{
  const keys=Object.fromEntries(Array.from({length:9},(_,index)=>[`v${index}`,randomBytes(32).toString('base64url')]));
  assert.throws(()=>parseCursorSigningKeyRing(JSON.stringify({activeKeyId:'v8',keys})),/OCS_CURSOR_SIGNING_KEY_RING/);
});
