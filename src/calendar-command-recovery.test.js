import test from 'node:test';
import assert from 'node:assert/strict';
import {commandFixture} from './calendar-command-test-fixture.js';
import {createCalendarCommandRecovery} from './calendar-command-recovery.js';
const eventId='81111111-1111-4111-8111-111111111111',claim='61111111-1111-4111-8111-111111111111';
function setup({parent=null,kind='update',state='committed'}={}){
 const f=commandFixture(),marker=f.journal.retain({eventId,claimId:parent,kind,version:3,key:crypto.randomUUID(),digest:'a'.repeat(64)}),wire=[],hooks={};let live=true,read=true,write=true;
 const client={async readCalendarWriteIntent(...args){wire.push(['lookup',...args]);return hooks.lookup?hooks.lookup():{eventId,claimId:parent,kind,version:3,state,recordId:state==='committed'?eventId:null}},async cancelCalendarWriteIntent(...args){wire.push(['fence',...args]);return hooks.fence?hooks.fence():{eventId,claimId:parent,kind,version:3,state:'cancelled',recordId:null}},async readCalendarEvent(...args){wire.push(['source',...args]);return hooks.source?hooks.source():{id:eventId,claimId:parent,version:9,status:'scheduled'}}};
 const resolved=[],options={client,...f.options,current:()=>live,canRead:()=>read,canWrite:()=>write,captureAuthority:()=>({auth:f.auth}),async checkAuthority(proof,{write:needsWrite}){return proof.auth===f.auth&&read&&(!needsWrite||write)&&(hooks.authority?await hooks.authority():true)},onResolved:async record=>{resolved.push(record);if(hooks.resolved)await hooks.resolved()}};
 return{...f,marker,wire,hooks,resolved,options,recovery:createCalendarCommandRecovery(options),setRead:v=>read=v,setWrite:v=>write=v,stop:()=>live=false,replaceAuth:()=>{f.auth={...f.auth,selectedAgency:{...f.auth.selectedAgency}}}};
}
for(const parent of [null,claim])for(const kind of ['update','cancel'])test('explicit recovery '+kind+' '+parent+' reads current advanced source before retirement',async()=>{
 const f=setup({parent,kind});assert.equal(await f.recovery.recover(),true);assert.deepEqual(f.wire.map(v=>v[0]),['lookup','source']);assert.equal(f.wire[0][1],parent);assert.equal(f.wire[0][3].kind,kind);assert.equal(f.wire[0][4],f.marker.key);assert.equal(f.resolved[0].version,9);assert.equal(f.resolved[0].status,'scheduled');assert.equal(f.map.size,0);assert.equal(f.recovery.view().message,'committed');
});
for(const state of ['unknown','legacy'])test('recovery '+state+' never infers absence or replays any command',async()=>{
 const f=setup({state});assert.equal(await f.recovery.recover(),false);assert.equal(f.recovery.view().message,state);assert.equal(f.journal.matches(f.marker),true);assert.deepEqual(f.wire.map(v=>v[0]),['lookup']);assert.equal(f.resolved.length,0);
});
test('explicit future fence resolves only its nonce without calling an event mutator',async()=>{
 const f=setup({state:'unknown'});assert.equal(await f.recovery.recover({cancel:true}),true);assert.deepEqual(f.wire.map(v=>v[0]),['fence']);assert.equal(f.recovery.view().message,'cancelled');assert.equal(f.resolved.length,0);assert.equal(f.map.size,0);
});
test('a fence that finds a committed command still reads the current singleton',async()=>{
 const f=setup();f.hooks.fence=()=>({eventId,claimId:null,kind:'update',version:3,state:'committed',recordId:eventId});assert.equal(await f.recovery.recover({cancel:true}),true);assert.deepEqual(f.wire.map(v=>v[0]),['fence','source']);assert.equal(f.resolved.length,1);
});
test('read-only current permission permits lookup but never a fence',async()=>{
 const f=setup();f.setWrite(false);assert.equal(f.recovery.view().canFence,false);assert.equal(await f.recovery.recover({cancel:true}),false);assert.equal(f.wire.length,0);assert.equal(await f.recovery.recover(),true);
});
for(const stage of ['lookup','source','authority'])test('permission/context loss during '+stage+' preserves correlation and suppresses private output',async()=>{
 const f=setup();if(stage==='authority')f.hooks.authority=async()=>{f.setRead(false);return true};else f.hooks[stage]=()=>{f.setRead(false);return stage==='lookup'?{eventId,claimId:null,kind:'update',version:3,state:'committed',recordId:eventId}:{id:eventId,claimId:null,version:9}};
 assert.equal(await f.recovery.recover(),false);assert.equal(f.map.size,1);assert.equal(f.resolved.length,0);assert.equal(f.recovery.view().error,'');assert.equal(f.recovery.view().message,'');assert.equal(f.recovery.view().canRecover,false);
});
for(const field of ['eventId','claimId','kind','version','state','recordId'])test('recovery rejects mismatched outcome '+field,async()=>{
 const f=setup();f.hooks.lookup=()=>({...{eventId,claimId:null,kind:'update',version:3,state:'committed',recordId:eventId},[field]:field==='version'?4:field==='claimId'?claim:'invalid'});assert.equal(await f.recovery.recover(),false);assert.equal(f.map.size,1);assert.equal(f.recovery.view().error,'invalidResult');assert.equal(f.resolved.length,0);
});
for(const record of [{id:eventId,claimId:claim,version:9},{id:eventId,claimId:null,version:0},{id:claim,claimId:null,version:9}])test('recovery refuses changed singleton '+JSON.stringify(record),async()=>{
 const f=setup();f.hooks.source=()=>record;assert.equal(await f.recovery.recover(),false);assert.equal(f.map.size,1);assert.equal(f.resolved.length,0);
});
test('storage retirement failure reports confirmed result while preserving nonce for a new recovery instance',async()=>{
 const f=setup(),remove=f.storage.removeItem;f.storage.removeItem=()=>{throw Error('Synthetic denied')};assert.equal(await f.recovery.recover(),false);assert.equal(f.recovery.view().error,'confirmedStorage');assert.equal(f.map.size,1);f.storage.removeItem=remove;const next=createCalendarCommandRecovery(f.options);assert.equal(await next.recover(),true);assert.equal(f.resolved.length,1);
});
test('refresh failure after retirement stays a confirmed command instead of suggesting a resend',async()=>{
 const f=setup();f.hooks.resolved=()=>{throw Error('Synthetic unavailable')};assert.equal(await f.recovery.recover(),false);assert.equal(f.recovery.view().error,'confirmedRefresh');assert.equal(f.recovery.view().message,'committed');assert.equal(f.map.size,0);
});
test('reset retires held generation and does not clear an opaque pending marker',async()=>{
 const f=setup();let release,entered;const waiting=new Promise(resolve=>entered=resolve);f.hooks.lookup=async()=>{entered();await new Promise(resolve=>release=resolve);return{eventId,claimId:null,kind:'update',version:3,state:'committed',recordId:eventId}};
 const run=f.recovery.recover();await waiting;assert.equal(await f.recovery.recover(),false);f.recovery.reset();release();assert.equal(await run,false);assert.equal(f.map.size,1);assert.equal(f.resolved.length,0);assert.equal(f.recovery.view().busy,false);
});
test('replacement marker during lookup is never retired',async()=>{
 const f=setup(),key=[...f.map.keys()][0],replacement=crypto.randomUUID();f.hooks.lookup=()=>{f.map.set(key,JSON.stringify({...f.marker,key:replacement}));return{eventId,claimId:null,kind:'update',version:3,state:'committed',recordId:eventId}};assert.equal(await f.recovery.recover(),false);assert.equal(JSON.parse(f.map.get(key)).key,replacement);assert.equal(f.resolved.length,0);
});
test('authority capture errors end cleanly without leaving busy or sending a request',async()=>{
 const f=setup();const next=createCalendarCommandRecovery({...f.options,captureAuthority(){throw Error('Synthetic changed')}});assert.equal(await next.recover(),false);assert.equal(next.view().busy,false);assert.equal(f.wire.length,0);assert.equal(f.map.size,1);
});

test('a new auth snapshot during lookup invalidates recovery even when permission booleans stay true',async()=>{
 const f=setup();f.hooks.lookup=()=>{f.replaceAuth();return{eventId,claimId:null,kind:'update',version:3,state:'committed',recordId:eventId}};assert.equal(await f.recovery.recover(),false);assert.equal(f.map.size,1);assert.equal(f.resolved.length,0);assert.deepEqual(f.wire.map(v=>v[0]),['lookup']);
});
