import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { contactChallengeKey, createContactChallengeKeyRing, parseContactChallengeKeyRing } from './contact-challenge-keyring.js';

const encode=(key)=>key.toString('base64url');

test('contact challenge key ring validates active and previous keys for rolling rotation',()=>{
  const previous=randomBytes(32),active=randomBytes(32);
  const ring=parseContactChallengeKeyRing(JSON.stringify({activeKeyId:'active-v2',keys:{'previous-v1':encode(previous),'active-v2':encode(active)}}));
  assert.equal(ring.activeKeyId,'active-v2');
  assert.deepEqual(contactChallengeKey(ring,'active-v2'),active);
  assert.deepEqual(contactChallengeKey(ring,'previous-v1'),previous);
  assert.equal(contactChallengeKey(ring,'retired-v0'),null);
});

test('contact challenge key ring fails closed on malformed, weak, oversized, or ambiguous configuration',()=>{
  for(const value of [undefined,'','not-json','[]',JSON.stringify({activeKeyId:'missing',keys:{}}),JSON.stringify({activeKeyId:'bad id',keys:{'bad id':encode(randomBytes(32))}}),JSON.stringify({activeKeyId:'k1',keys:{k1:encode(randomBytes(16))}}),JSON.stringify({activeKeyId:'k1',keys:{k1:`${encode(randomBytes(32))}=`}}),JSON.stringify({activeKeyId:'k1',keys:{k1:encode(randomBytes(32)),k2:encode(randomBytes(32)),k3:encode(randomBytes(32)),k4:encode(randomBytes(32)),k5:encode(randomBytes(32)),k6:encode(randomBytes(32)),k7:encode(randomBytes(32)),k8:encode(randomBytes(32)),k9:encode(randomBytes(32))}})]) {
    assert.throws(()=>parseContactChallengeKeyRing(value),/configuration is invalid/);
  }
  assert.throws(()=>parseContactChallengeKeyRing(JSON.stringify({activeKeyId:'k1',keys:{k1:encode(randomBytes(32))},extra:true})),/configuration is invalid/);
});

test('only local development may use an ephemeral fallback key',()=>{
  const key=Buffer.alloc(32,42);
  const ring=createContactChallengeKeyRing({serialized:'',runtime:'local-development',random:size=>{assert.equal(size,32);return key;}});
  assert.equal(ring.activeKeyId,'local-process');
  assert.deepEqual(ring.keys.get('local-process'),key);
  assert.throws(()=>createContactChallengeKeyRing({serialized:'',runtime:'production'}),/must be configured/);
  assert.throws(()=>createContactChallengeKeyRing({serialized:'',runtime:'test'}),/must be configured/);
});
