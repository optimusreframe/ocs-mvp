import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateStaffClaimView, validateStaffClaimViewConfiguration, staffClaimViewQuery, STAFF_CLAIM_VIEW_SORTS,staffClaimViewCustomKeys } from '../src/staff-claim-views.js';
const base = () => ({schemaVersion:1,q:' Synthetic ',status:'open',clientId:null,sort:'updated_desc',columns:['claimNumber','clientName','status']});
const rejects = input => assert.throws(() => validateStaffClaimViewConfiguration(input), error => error.status === 422 && !error.message.includes('PRIVATE'));

test('personal claim view configuration restores only current claim query tokens and display columns', () => {
  const input=base(),view=validateStaffClaimView({name:' Synthetic view ',configuration:input});
  input.columns.push('stage');
  assert.equal(view.name,'Synthetic view');assert.deepEqual(view.configuration.columns,['claimNumber','clientName','status']);
  assert.ok(Object.isFrozen(view)&&Object.isFrozen(view.configuration)&&Object.isFrozen(view.configuration.columns));
  assert.deepEqual(staffClaimViewQuery(view.configuration),{q:'Synthetic',status:'open',sort:'updated_desc'});
  for(const sort of STAFF_CLAIM_VIEW_SORTS) assert.equal(staffClaimViewQuery({...base(),sort}).sort,sort);
});
test('personal claim view rejects stored authority, pagination, snapshots and executable configuration', () => {
  for(const key of ['agencyId','membershipId','capabilities','cursor','limit','items','sql','url','__proto__']) rejects(Object.assign(Object.create(null),base(),{[key]:'PRIVATE'}));
  for(const patch of [{schemaVersion:3},{q:'PRIVATE\n'},{q:'x'.repeat(101)},{status:'all'},{sort:'PRIVATE DESC'},{clientId:'PRIVATE'},{columns:[]},{columns:['status','status']},{columns:['mortgage']},{columns:['__proto__']},{columns:new Array(2)}])rejects({...base(),...patch});
  rejects(null);rejects([]);rejects({...base(),q:undefined});
  const getter={...base()};Object.defineProperty(getter,'q',{get(){throw Error('must not execute getter')}});rejects(getter);
});
test('personal claim view uses bounded plain names and canonical client identifiers without granting scope', () => {
  for(const name of ['', ' ', 'PRIVATE\u0000', 'x'.repeat(81)])assert.throws(()=>validateStaffClaimView({name,configuration:base()}),e=>e.status===422);
  assert.throws(()=>validateStaffClaimView({name:'Synthetic',configuration:base(),agencyId:'PRIVATE'}),e=>e.status===422);
  const clientId='AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
  assert.equal(staffClaimViewQuery({...base(),clientId}).clientId,clientId.toLowerCase());
});

test('Claim v2 selects stable custom tokens without changing query authority or v1 vocabulary',()=>{const c=validateStaffClaimViewConfiguration({...base(),schemaVersion:2,columns:['claimNumber','custom:amount','custom:flag']});assert.deepEqual(staffClaimViewCustomKeys(c),['amount','flag']);assert.equal(c.schemaVersion,2);assert.deepEqual(staffClaimViewQuery(c),{q:'Synthetic',status:'open',sort:'updated_desc'});rejects({...c,schemaVersion:1});rejects({...c,columns:Array.from({length:11},(_,i)=>'custom:key_'+i)});assert.equal(validateStaffClaimViewConfiguration({...base(),schemaVersion:2,columns:['claimNumber','clientName','lossType','lossDate','region','stage','status',...Array.from({length:10},(_,i)=>'custom:key_'+i)]}).columns.length,17)});
test('Claim column arrays reject getters and hidden authority without reading values',()=>{let ran=false;const columns=['claimNumber'];Object.defineProperty(columns,'0',{get(){ran=true;return 'claimNumber'}});rejects({...base(),columns});assert.equal(ran,false);rejects({...base(),columns:Object.assign(['claimNumber'],{authority:true})});rejects({...base(),schemaVersion:2,columns:['custom:a']});rejects({...base(),schemaVersion:2,columns:['custom:flag','custom:flag']});});
