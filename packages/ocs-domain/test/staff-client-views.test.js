import {test}from'node:test';import assert from'node:assert/strict';
import {validateStaffClientView,validateStaffClientViewConfiguration,staffClientViewQuery,STAFF_CLIENT_VIEW_COLUMNS,STAFF_CLIENT_VIEW_SORTS,staffClientViewCustomKeys,validateStaffClientCustomFieldKeys}from'../src/staff-client-views.js';
const config=()=>({schemaVersion:1,q:'  Synthetic search  ',status:'all',sort:'name_asc',columns:['displayName','email','status']});
const invalid=fn=>assert.throws(fn,e=>e.status===422&&e.code==='VALIDATION_ERROR');
test('personal Client view validation snapshots and freezes canonical preference data',()=>{
 const input={name:'  Synthetic view  ',configuration:config()},value=validateStaffClientView(input);input.configuration.columns.push('phone');input.name='Later';assert.equal(value.name,'Synthetic view');assert.equal(value.configuration.q,'Synthetic search');assert.deepEqual(value.configuration.columns,['displayName','email','status']);assert.ok(Object.isFrozen(value)&&Object.isFrozen(value.configuration)&&Object.isFrozen(value.configuration.columns));
});
test('personal Client preferences only admit current Client filter/sort/column vocabulary',()=>{
 for(const status of ['all','active','archived'])for(const sort of STAFF_CLIENT_VIEW_SORTS)assert.equal(validateStaffClientViewConfiguration({...config(),status,sort,columns:[...STAFF_CLIENT_VIEW_COLUMNS]}).status,status);
 for(const extra of [{agencyId:'authority'},{ownerMembershipId:'authority'},{cursor:'opaque'},{limit:100},{results:[]},{permissions:['clients.write']},{clientId:'scope'},{sql:'select'}])invalid(()=>validateStaffClientViewConfiguration({...config(),...extra}));
 for(const bad of [{schemaVersion:3},{status:'open'},{sort:'updated_desc'},{q:'x'.repeat(101)},{q:'Synthetic\n'},{columns:[]},{columns:['mortgage']},{columns:['email','email']},{columns:Array(1)},{columns:[null]},{columns:['displayName','email','phone','status','createdAt','id']}])invalid(()=>validateStaffClientViewConfiguration({...config(),...bad}));
});
test('personal Client view rejects opaque authority, prototype/getter and symbol pollution without evaluating getters',()=>{
 for(const body of [null,[],{name:'x',configuration:config(),owner:'forged'},Object.assign(Object.create({owner:'forged'}),{name:'x',configuration:config()}),{name:'x',configuration:config(),[Symbol('hidden')]:'x'}])invalid(()=>validateStaffClientView(body));
 let getterCalled=false;const body={configuration:config()};Object.defineProperty(body,'name',{enumerable:true,get(){getterCalled=true;return 'x'}});invalid(()=>validateStaffClientView(body));assert.equal(getterCalled,false);
 const c=config();Object.defineProperty(c,'q',{enumerable:true,get(){getterCalled=true;return 'x'}});invalid(()=>validateStaffClientViewConfiguration(c));assert.equal(getterCalled,false);
 const columns=['displayName'];Object.defineProperty(columns,'0',{enumerable:true,get(){getterCalled=true;return 'displayName'}});invalid(()=>validateStaffClientViewConfiguration({...config(),columns}));assert.equal(getterCalled,false);
});
test('personal Client name/query bounds reject controls and retain literal text without interpretation',()=>{
 for(const name of ['',' ','x'.repeat(81),'Synthetic\n','Synthetic\u007f'])invalid(()=>validateStaffClientView({name,configuration:config()}));assert.equal(validateStaffClientView({name:'<b>Open</b>',configuration:{...config(),q:'<script>synthetic</script>'}}).name,'<b>Open</b>');assert.equal(validateStaffClientView({name:'x'.repeat(80),configuration:{...config(),q:'x'.repeat(100)}}).name.length,80);
});
test('applying Client preferences yields query tokens only and cannot grant contacts or row ownership',()=>{
 const q=staffClientViewQuery(config());assert.deepEqual(q,{q:'Synthetic search',status:'all',sort:'name_asc'});assert.ok(Object.isFrozen(q));assert.deepEqual(Object.keys(q),['q','status','sort']);
});

test('Client v2 columns preserve stable literal field tokens without labels or data and retain v1 limits',()=>{const input={...config(),schemaVersion:2,columns:['displayName','custom:amount','custom:flag']},c=validateStaffClientViewConfiguration(input);assert.equal(c.schemaVersion,2);assert.deepEqual(staffClientViewCustomKeys(c),['amount','flag']);assert.deepEqual(staffClientViewQuery(c),{q:'Synthetic search',status:'all',sort:'name_asc'});assert.ok(Object.isFrozen(c.columns));invalid(()=>validateStaffClientViewConfiguration({...input,schemaVersion:1}));for(const columns of [['custom:secret','custom:secret'],['custom:a'],['custom:<b>value</b>'],Array.from({length:11},(_,i)=>'custom:field_'+i)])invalid(()=>validateStaffClientViewConfiguration({...input,columns}));});
test('Client projection request keys are bounded, closed, distinct and descriptor-safe before transport',()=>{assert.deepEqual(validateStaffClientCustomFieldKeys([]),[]);assert.deepEqual(validateStaffClientCustomFieldKeys(['zero_value','false_value']),['zero_value','false_value']);for(const value of [null,{},['A_bad'],['bad:key'],['dup','dup'],Array(1),Array.from({length:11},(_,i)=>'key_'+i)])invalid(()=>validateStaffClientCustomFieldKeys(value));let ran=false;const keys=[];Object.defineProperty(keys,'0',{get(){ran=true;return 'getter'}});invalid(()=>validateStaffClientCustomFieldKeys(keys));assert.equal(ran,false);invalid(()=>validateStaffClientCustomFieldKeys(Object.assign(['note'],{authority:'forged'})));});
