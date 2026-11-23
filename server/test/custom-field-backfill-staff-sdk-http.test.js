import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {createBackfillWriter} from '../../src/staff-custom-field-backfill-writer.js';
import {prepareBackfillCommand} from '../../src/staff-custom-field-backfill-sdk.js';

async function setup(t){
  const h=await fixture(t,{seedViews:false}),origin=await h.app.listen({host:'127.0.0.1',port:0});
  h.actors.reviewer={...h.actors['admin-a'],id:randomUUID(),membershipId:randomUUID()};
  await admin.query('INSERT INTO auth_principals(id)VALUES($1)',[h.actors.reviewer.id]);
  await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status)VALUES($1,$2,$3,'agency_admin','active')",[h.actors.reviewer.membershipId,h.agency,h.actors.reviewer.id]);
  const sessions=new Map(),wire=[];let cut=null;
  function session(who='admin-a'){
    if(sessions.has(who))return sessions.get(who);
    const actor=h.actors[who],auth={mode:'workspace-unavailable',selectedAgency:{agencyId:h.agency,membershipId:actor.membershipId,role:'agency_admin'}},map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
    const client=createStaffClaimsWorkspace({agencyId:h.agency,fetchImpl:async(path,options)=>{
      h.setActor(actor);const mutation=options.method==='POST'&&(/\/custom-fields\/[^/]+\/backfills$/.test(path)||/\/custom-field-backfills\/[^/]+\/(submit|decision|cancel)$/.test(path));
      wire.push({who,path,method:options.method??'GET',body:options.body,key:options.headers['idempotency-key'],version:options.headers['if-match']});
      if(mutation&&cut==='before'){cut=null;throw Error('Synthetic cut before dispatch');}
      const res=await fetch(new URL(path,origin),options);
      if(mutation&&cut==='after'){cut=null;assert.ok(res.ok);await res.arrayBuffer();throw Error('Synthetic ACK lost after SQL commit');}return res;
    }});
    let denied=0;const config={client,getContext:()=>auth,getStorage:()=>storage,current:()=>true,onDenied:()=>denied++};
    const value={client,sdk:client.customFieldBackfills(),map,auth,writer:()=>createBackfillWriter(config),get denied(){return denied;}};sessions.set(who,value);return value;
  }
  async function seed(path,body){h.setActor(h.actors['admin-a']);const r=await fetch(new URL(path,origin),{method:'POST',headers:{'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify(body)});assert.equal(r.status,201);return r.json();}
  const client=await seed('/v1/clients',{displayName:'T2254 Synthetic client'}),field=await seed('/v1/agency/custom-fields',{entityType:'client',fieldKey:'synthetic_backfill',label:'T2254 Synthetic field',fieldType:'text',required:false});
  const create=()=>({kind:'create',targetId:null,version:null,fieldId:field.id,body:{fieldVersion:field.version,items:[{recordId:client.id,value:'PRIVATE synthetic backfill value'}]}});
  const command=(kind,row,decision)=>({kind,targetId:row.id,version:row.version,fieldId:null,body:kind==='decide'?{decision}:{} });
  const business=()=>wire.filter(x=>x.method==='POST'&&(/\/custom-fields\/[^/]+\/backfills$/.test(x.path)||/\/custom-field-backfills\/[^/]+\/(submit|decision|cancel)$/.test(x.path)));
  const purge=()=>admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[h.agency]);
  const facts=async()=>{const out={};for(const table of ['custom_field_backfills','clients','agency_custom_fields','audit_events'])out[table]=(await admin.query('SELECT to_jsonb(t)row FROM '+table+' t WHERE agency_id=$1 ORDER BY to_jsonb(t)::text',[h.agency])).rows;return out;};
  return {...h,session,create,command,business,purge,facts,field,client,set cut(v){cut=v}};
}
for(const terminal of ['approve','reject','cancel'])test('Backfill actual Staff SDK/writer recovers create/submit/'+terminal+' ACK losses after purge without redispatch',async t=>{
  const h=await setup(t),requester=h.session(),reviewer=h.session('reviewer');let w=requester.writer();
  const recover=async(s,writer,input,reload=false)=>{
    h.cut='after';assert.equal(await writer.submit(input),false);const marker=writer.view().marker;assert.ok(marker);assert.doesNotMatch([...s.map.values()].join(),/PRIVATE|items|value|fieldId|decision/);
    await h.purge();const before=await h.facts(),writes=h.business().length;if(reload){writer.dispose();writer=s.writer();assert.equal(writer.view().canRetry,false);}
    assert.equal(await writer.recover('retry'),true);assert.equal(h.business().length,writes);assert.equal(s.map.size,0);assert.deepEqual(await h.facts(),before);return{writer,row:await s.sdk.get((await s.sdk.list()).items[0].id)};
  };
  let r=await recover(requester,w,h.create(),true);w=r.writer;let row=r.row;assert.equal(row.status,'draft');assert.equal(row.items.length,1);
  r=await recover(requester,w,h.command('submit',row));w=r.writer;row=r.row;assert.equal(row.status,'pending');assert.equal(row.items.length,1);
  const s=terminal==='cancel'?requester:reviewer,decider=terminal==='cancel'?w:s.writer();r=await recover(s,decider,h.command(terminal==='cancel'?'cancel':'decide',row,terminal),true);row=r.row;
  assert.equal(row.status,{approve:'applied',reject:'rejected',cancel:'cancelled'}[terminal]);assert.deepEqual(row.items,[]);assert.equal(row.version,3);
  const values=(await admin.query('SELECT custom_values FROM clients WHERE id=$1',[h.client.id])).rows[0].custom_values;
  assert.equal(values.synthetic_backfill,terminal==='approve'?'PRIVATE synthetic backfill value':undefined);
  assert.equal((await admin.query('SELECT count(*)::int n FROM custom_field_backfills WHERE agency_id=$1',[h.agency])).rows[0].n,1);w.dispose();r.writer.dispose();
});
test('Backfill actual SDK frozen pre-dispatch retry and reload unknown fence preserve original nonce/body',async t=>{
  const h=await setup(t),s=h.session();let w=s.writer();const input=h.create();h.cut='before';await w.submit(input);input.body.items[0].value='mutated caller';assert.equal(w.view().canRetry,true);await w.recover('retry');const writes=h.business();assert.equal(writes.length,2);assert.deepEqual(writes[0],writes[1]);assert.equal((await s.sdk.get((await s.sdk.list()).items[0].id)).items[0].value,'PRIVATE synthetic backfill value');
  h.cut='before';const future=h.create();await w.submit(future);const marker=w.view().marker;assert.ok(marker);w.dispose();w=s.writer();assert.equal(w.view().canRetry,false);const n=h.business().length;await w.recover('retry');assert.equal(w.view().message,'unknown');assert.equal(h.business().length,n);await w.recover('fence');assert.equal(s.map.size,0);
  await assert.rejects(s.sdk.execute(prepareBackfillCommand({...future,key:marker.key})),e=>e.status===409);assert.equal((await s.sdk.list()).items.length,1);w.dispose();
});
test('Backfill actual SDK refuses requester self review and lost role, retaining marker without another dispatch',async t=>{
  const h=await setup(t),s=h.session(),w=s.writer();await w.submit(h.create());let row=(await s.sdk.list()).items[0];await w.submit(h.command('submit',row));row=await s.sdk.get(row.id);
  await w.submit(h.command('decide',row,'approve'));assert.equal(w.view().message,'rejected');assert.equal(w.view().canRetry,false);const writes=h.business().length;await w.recover('retry');assert.equal(h.business().length,writes);await w.recover('fence');assert.equal(s.map.size,0);
  const reviewer=h.session('reviewer'),rw=reviewer.writer();h.cut='before';await rw.submit(h.command('decide',row,'approve'));await admin.query("UPDATE memberships SET role='assistant' WHERE id=$1",[h.actors.reviewer.membershipId]);h.actors.reviewer.role='assistant';const n=h.business().length;await rw.recover('retry');assert.equal(reviewer.denied,1);assert.equal(rw.view().canRetry,false);assert.equal(reviewer.map.size,1);assert.equal(h.business().length,n);assert.equal((await s.sdk.get(row.id)).status,'pending');w.dispose();rw.dispose();
});
test('Backfill actual SDK list follows independent state-bound cursor pages and never exposes staged values',async t=>{
  const h=await setup(t),s=h.session();for(let n=0;n<3;n++)await s.sdk.execute(prepareBackfillCommand({...h.create(),key:randomUUID()}));
  const seen=[];let cursor=null;do{const page=await s.sdk.list({status:'draft',limit:1,cursor});assert.equal(page.items.length,1);assert.deepEqual(page.items[0].items,[]);seen.push(page.items[0].id);cursor=page.nextCursor;}while(cursor);
  assert.equal(new Set(seen).size,3);const page=await s.sdk.list({status:'draft',limit:1});await assert.rejects(s.sdk.list({status:'pending',limit:1,cursor:page.nextCursor}),e=>e.status===400);assert.equal((await s.sdk.get(seen[0])).items.length,1);
});
test('Backfill actual SDK reviewed required-field promotion covers every active client without storing staged values in intent',async t=>{
  const h=await setup(t),s=h.session(),w=s.writer();
  await s.client.createClient({displayName:'T2254 Synthetic second target'},randomUUID());
  await s.client.createClient({displayName:'T2254 Synthetic third target'},randomUUID());
  const all=(await admin.query("SELECT id FROM clients WHERE agency_id=$1 AND status<>'deleted' ORDER BY id",[h.agency])).rows;assert.equal(all.length,3);
  const input=h.create();input.body.makeRequired=true;input.body.items=all.map(row=>({recordId:row.id,value:'Synthetic required'}));assert.equal(await w.submit(input),true);
  let row=(await s.sdk.list()).items[0];assert.equal(row.setRequired,true);assert.equal(row.itemCount,all.length);await w.submit(h.command('submit',row));row=await s.sdk.get(row.id);
  const reviewer=h.session('reviewer'),rw=reviewer.writer();assert.equal(await rw.submit(h.command('decide',row,'approve')),true);row=await reviewer.sdk.get(row.id);assert.equal(row.status,'applied');assert.deepEqual(row.items,[]);
  const field=await s.client.getCustomField(h.field.id,'client');assert.equal(field.required,true);assert.equal(field.version,2);assert.equal((await admin.query("SELECT count(*)::int n FROM clients WHERE agency_id=$1 AND status<>'deleted' AND custom_values->>'synthetic_backfill'='Synthetic required'",[h.agency])).rows[0].n,all.length);assert.equal(s.map.size,0);assert.equal(reviewer.map.size,0);w.dispose();rw.dispose();
});
