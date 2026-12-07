import {profileAccessCapabilities} from './staff-auth-profile-access-test-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStaffAuthSession } from './staff-auth-session.js';

const agencyA={agencyId:'11111111-1111-4111-8111-111111111111',displayName:'Coastal Adjusting',membershipId:'71111111-1111-4111-8111-111111111111',role:'adjuster'};
const agencyB={agencyId:'22222222-2222-4222-8222-222222222222',displayName:'Northstar Claims',membershipId:'72222222-2222-4222-8222-222222222222',role:'agency_admin'};
const profile={legalName:'Northstar Claims LLC',contactEmail:'office@northstar.example.invalid',phone:'+1 407 555 0100',city:'Orlando',website:'https://northstar.example.invalid',licensedStates:['FL','GA'],brandColor:'#3867d6'};
const agencyDetails={id:agencyB.agencyId,displayName:agencyB.displayName,status:'active',timeZone:'America/New_York',settingsVersion:1,companyProfile:{legalName:'Northstar Claims LLC',contactEmail:'office@northstar.example.invalid',contactPhone:'+1 407 555 0100',city:'Orlando',website:'https://northstar.example.invalid',licensedStates:['FL','GA'],brandColor:'#3867d6'}};
const json=(status,body)=>({status,ok:status>=200&&status<300,json:async()=>body});
const demoActorHeaders=(actor,headers={})=>({'x-ocs-demo-actor':actor,...headers});
function storageMock(initial={}){
  const values=new Map(Object.entries(initial));
  return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key),values};
}

test('no configured OIDC provider preserves the local demo mode',async()=>{
  let calls=0;
  const client=createStaffAuthSession({isDev:true,demoActorHeaders,storage:storageMock(),location:{assign(){}},fetchImpl:async()=>{calls++;return json(503,{})}});
  assert.equal(client.snapshot.mode,'pending');
  assert.equal((await client.inspect()).mode,'demo');
  assert.equal(calls,1);
  assert.deepEqual(client.actorHeaders('adjuster-a'),{'x-ocs-demo-actor':'adjuster-a'});
});

test('a disconnected auth API falls back only to the development demo when explicitly enabled',async()=>{
  const development=createStaffAuthSession({isDev:true,allowDemoFallback:true,demoActorHeaders,storage:storageMock(),location:{assign(){}},fetchImpl:async()=>{throw new TypeError('fetch failed')}});
  assert.equal((await development.inspect()).mode,'demo');
  assert.deepEqual(development.actorHeaders('admin-a'),{'x-ocs-demo-actor':'admin-a'});

  const production=createStaffAuthSession({isDev:false,allowDemoFallback:false,storage:storageMock(),location:{assign(){}},fetchImpl:async()=>{throw new TypeError('fetch failed')}});
  assert.equal((await production.inspect()).mode,'error');
  assert.deepEqual(production.actorHeaders('admin-a'),{});
});

test('a stalled auth-session request times out to local demo only in development and aborts the request',async()=>{
  let developmentAborted=false;
  const development=createStaffAuthSession({isDev:true,allowDemoFallback:true,authRequestTimeoutMs:5,demoActorHeaders,storage:storageMock(),location:{assign(){}},fetchImpl:async(_url,options)=>new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{developmentAborted=true;reject(new Error('aborted'))},{once:true}))});
  assert.equal((await development.inspect()).mode,'demo');
  assert.equal(developmentAborted,true);
  assert.deepEqual(development.actorHeaders('admin-a'),{'x-ocs-demo-actor':'admin-a'});

  let productionAborted=false;
  const production=createStaffAuthSession({isDev:false,allowDemoFallback:false,authRequestTimeoutMs:5,storage:storageMock(),location:{assign(){}},fetchImpl:async(_url,options)=>new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{productionAborted=true;reject(new Error('aborted'))},{once:true}))});
  assert.equal((await production.inspect()).mode,'error');
  assert.equal(productionAborted,true);
  assert.deepEqual(production.actorHeaders('admin-a'),{});
});

test('auth request timeout must be a bounded positive integer',()=>{
  for(const authRequestTimeoutMs of [0,-1,1.5,120001])assert.throws(()=>createStaffAuthSession({authRequestTimeoutMs,storage:storageMock(),location:{assign(){}},fetchImpl:async()=>json(503,{})}),/timeout must be between/);
});

test('a synchronous auth transport exception clears its timeout and becomes a closed state',async()=>{
  const client=createStaffAuthSession({isDev:false,authRequestTimeoutMs:100,storage:storageMock(),location:{assign(){}},fetchImpl:()=>{throw new Error('offline')}});
  assert.equal((await client.inspect()).mode,'error');
  assert.deepEqual(client.actorHeaders('admin-a'),{});
});

test('a stalled agency-membership lookup stays closed instead of falling back after a verified session',async()=>{
  let membershipRequestAborted=false;
  const client=createStaffAuthSession({isDev:true,allowDemoFallback:true,authRequestTimeoutMs:5,demoActorHeaders,storage:storageMock(),location:{assign(){}},fetchImpl:async(url,options)=>url==='/v1/auth/session'
    ?json(200,{authenticated:true,purpose:'staff'})
    :new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{membershipRequestAborted=true;reject(new Error('aborted'))},{once:true}))});
  assert.equal((await client.inspect()).mode,'error');
  assert.equal(membershipRequestAborted,true);
  assert.deepEqual(client.actorHeaders('admin-a'),{});
});

test('configured OIDC without a staff session never falls back to a demo actor',async()=>{
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async()=>json(401,{})});
  assert.equal((await client.inspect()).mode,'login-required');
  assert.deepEqual(client.actorHeaders('admin-a'),{});
});

test('a single active agency binds every local API request to that agency without demo identity headers',async()=>{
  const calls=[];
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url,options)=>{
    calls.push({url,options});
    return url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):json(200,{items:[agencyA],nextCursor:null});
  }});
  const state=await client.inspect();
  assert.equal(state.mode,'workspace-unavailable');
  assert.equal(state.selectedAgency.roleLabel,'Adjuster');
  assert.deepEqual(client.actorHeaders('adjuster-a',{'if-match':'"2"'}),{'x-ocs-agency-id':agencyA.agencyId,'if-match':'"2"'});
  assert.ok(calls.every(call=>call.options.credentials==='same-origin'&&call.options.cache==='no-store'&&call.options.redirect==='error'));
});

test('multiple agencies require an explicit authorized choice and remember only an allowed agency ID',async()=>{
  const storage=storageMock();
  const client=createStaffAuthSession({isDev:true,storage,location:{assign(){}},fetchImpl:async url=>url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):json(200,{items:[agencyA,agencyB],nextCursor:null})});
  assert.equal((await client.inspect()).mode,'agency-selection-required');
  assert.equal(client.selectAgency('33333333-3333-4333-8333-333333333333'),false);
  assert.equal(client.snapshot.mode,'agency-selection-required');
  assert.equal(client.selectAgency(agencyB.agencyId),true);
  assert.equal(client.snapshot.mode,'workspace-unavailable');
  assert.equal(client.snapshot.selectedAgency.roleLabel,'Admin');
  assert.equal(storage.getItem('ocs-staff-active-agency-v1'),agencyB.agencyId);
  assert.deepEqual(client.actorHeaders('anything'),{'x-ocs-agency-id':agencyB.agencyId});
});

test('agency discovery follows bounded cursor pages before restoring the remembered tenant',async()=>{
  const storage=storageMock({'ocs-staff-active-agency-v1':agencyB.agencyId});const urls=[];
  const client=createStaffAuthSession({isDev:true,storage,location:{assign(){}},fetchImpl:async url=>{
    if(url.endsWith('/session'))return json(200,{authenticated:true,purpose:'staff'});
    urls.push(url);const query=new URL(url,'https://ocs.example.invalid').searchParams;
    assert.equal(query.get('limit'),'100');
    if(!query.has('cursor'))return json(200,{items:[agencyA],nextCursor:'signed-page-two'});
    assert.equal(query.get('cursor'),'signed-page-two');
    return json(200,{items:[agencyB],nextCursor:null});
  }});
  const state=await client.inspect();
  assert.equal(urls.length,2);
  assert.equal(state.mode,'workspace-unavailable');
  assert.equal(state.agencies.length,2);
  assert.equal(state.selectedAgency.agencyId,agencyB.agencyId);
});

test('agency discovery sorts the completed page set for display after using stable ID cursors',async()=>{
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async url=>{
    if(url.endsWith('/session'))return json(200,{authenticated:true,purpose:'staff'});
    const query=new URL(url,'https://ocs.example.invalid').searchParams;
    return query.has('cursor')?json(200,{items:[agencyA],nextCursor:null}):json(200,{items:[agencyB],nextCursor:'stable-id-cursor'});
  }});
  const state=await client.inspect();
  assert.deepEqual(state.agencies.map(agency=>agency.displayName),['Coastal Adjusting','Northstar Claims']);
  assert.equal(state.mode,'agency-selection-required');
});

test('agency discovery fails closed when a continuation cursor repeats',async()=>{
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async url=>url.endsWith('/session')
    ?json(200,{authenticated:true,purpose:'staff'})
    :new URL(url,'https://ocs.example.invalid').searchParams.has('cursor')
      ?json(200,{items:[agencyB],nextCursor:'same-page'})
      :json(200,{items:[agencyA],nextCursor:'same-page'})});
  const state=await client.inspect();
  assert.equal(state.mode,'error');
  assert.match(state.error,/repitió un cursor/);
  assert.deepEqual(client.actorHeaders('adjuster-a'),{});
});

test('changing an active agency clears the preference and requires another authorized membership choice',async()=>{
  const storage=storageMock();
  const client=createStaffAuthSession({isDev:true,storage,location:{assign(){}},fetchImpl:async url=>url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):json(200,{items:[agencyA,agencyB],nextCursor:null})});
  await client.inspect();
  assert.equal(client.selectAgency(agencyA.agencyId),true);
  assert.equal(storage.getItem('ocs-staff-active-agency-v1'),agencyA.agencyId);
  assert.equal(client.changeAgency(),true);
  assert.equal(client.snapshot.mode,'agency-selection-required');
  assert.equal(client.snapshot.selectedAgency,null);
  assert.equal(storage.getItem('ocs-staff-active-agency-v1'),null);
  assert.deepEqual(client.actorHeaders('ignored'),{});
  assert.equal(client.selectAgency('33333333-3333-4333-8333-333333333333'),false);
  assert.equal(client.selectAgency(agencyB.agencyId),true);
  assert.equal(client.snapshot.selectedAgency.agencyId,agencyB.agencyId);
  assert.deepEqual(client.actorHeaders('ignored'),{'x-ocs-agency-id':agencyB.agencyId});
});

test('production auth fails closed for demo and agency switching is unavailable for a single agency',async()=>{
  const requested=[];
  const demo=createStaffAuthSession({isDev:false,storage:storageMock(),location:{assign(){}},fetchImpl:async url=>{requested.push(url);return json(503,{})}});
  assert.equal((await demo.inspect()).mode,'error');
  assert.match(demo.snapshot.error,/permanece cerrado/);
  assert.deepEqual(requested,['/v1/auth/session']);
  assert.equal(demo.changeAgency(),false);
  assert.deepEqual(demo.actorHeaders('adjuster-a'),{});
  const single=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async url=>url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):json(200,{items:[agencyA],nextCursor:null})});
  await single.inspect();
  assert.equal(single.changeAgency(),false);
  assert.equal(single.snapshot.mode,'workspace-unavailable');
  assert.equal(single.snapshot.selectedAgency.agencyId,agencyA.agencyId);
});

test('production auth discovers only verified same-origin agency memberships and never emits demo actor headers',async()=>{
  const requests=[];
  const client=createStaffAuthSession({isDev:false,storage:storageMock(),location:{assign(){}},fetchImpl:async(url,options={})=>{
    requests.push({url,options});
    if(url==='/v1/auth/session')return json(200,{authenticated:true,purpose:'staff'});
    if(url.startsWith('/v1/auth/agencies?'))return json(200,{items:[agencyA],nextCursor:null});
    throw new Error(`Unexpected request ${url}`);
  }});
  assert.equal(client.snapshot.mode,'pending');
  const state=await client.inspect();
  assert.equal(state.mode,'workspace-unavailable');
  assert.equal(state.selectedAgency.agencyId,agencyA.agencyId);
  assert.deepEqual(client.actorHeaders('ignored'),{'x-ocs-agency-id':agencyA.agencyId});
  assert.ok(requests.every(({options})=>options.credentials==='same-origin'&&options.cache==='no-store'&&options.redirect==='error'));
});

test('production agency profile remains tenant-bound and validated through the same-origin API',async()=>{
  const calls=[];
  const client=createStaffAuthSession({isDev:false,storage:storageMock(),location:{assign(){}},fetchImpl:async(url,options={})=>{
    calls.push({url,options});
    if(url==='/v1/auth/session')return json(200,{authenticated:true,purpose:'staff'});
    if(url.startsWith('/v1/auth/agencies?'))return json(200,{items:[agencyB],nextCursor:null});
    if(url==='/v1/agency/my-capabilities')return json(200,profileAccessCapabilities(agencyB.role));
    if(url==='/v1/agency')return json(200,agencyDetails);
    throw new Error(`Unexpected request ${url}`);
  }});
  await client.inspect();
  const result=await client.loadSelectedAgencyProfile();
  assert.equal(result.ok,true);
  assert.equal(result.agency.id,agencyB.agencyId);
  const request=calls.find(({url})=>url==='/v1/agency');
  assert.equal(request.options.headers['x-ocs-agency-id'],agencyB.agencyId);
  assert.equal(request.options.credentials,'same-origin');
});

test('a remembered agency is reused only when the current session still has that membership',async()=>{
  const storage=storageMock({'ocs-staff-active-agency-v1':agencyB.agencyId});
  const client=createStaffAuthSession({isDev:true,storage,location:{assign(){}},fetchImpl:async url=>url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):json(200,{items:[agencyA,agencyB],nextCursor:null})});
  const state=await client.inspect();
  assert.equal(state.mode,'workspace-unavailable');
  assert.equal(state.selectedAgency.agencyId,agencyB.agencyId);
});

test('malformed agency data and unavailable auth APIs fail closed',async()=>{
  const malformed=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async url=>url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):json(200,{items:[{...agencyA,role:'superadmin'}]})});
  assert.equal((await malformed.inspect()).mode,'error');
  assert.deepEqual(malformed.actorHeaders('admin-a'),{});
  const unavailable=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async()=>json(502,{})});
  assert.equal((await unavailable.inspect()).mode,'error');
  assert.deepEqual(unavailable.actorHeaders('admin-a'),{});
});

test('first-agency provisioning is available only to an authenticated identity with no agency and refreshes the verified membership',async()=>{
  const requests=[];let provisioned=false;
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url,options={})=>{
    requests.push({url,options});
    if(url.endsWith('/session'))return json(200,{authenticated:true,purpose:'staff'});
    if(url.startsWith('/v1/auth/agencies?'))return json(200,{items:provisioned?[agencyB]:[],nextCursor:null});
    if(url==='/v1/auth/agencies'&&options.method==='POST'){provisioned=true;return json(201,{agencyId:agencyB.agencyId,membershipId:agencyB.membershipId,displayName:'Northstar Claims',role:'agency_admin',created:true})}
    throw new Error(`Unexpected request ${url}`);
  }});
  assert.equal((await client.inspect()).mode,'no-agencies');
  const result=await client.provisionFirstAgency('Northstar Claims',profile);
  assert.equal(result.ok,true);
  assert.equal(client.snapshot.mode,'workspace-unavailable');
  assert.equal(client.snapshot.selectedAgency.agencyId,agencyB.agencyId);
  const request=requests.find(item=>item.url==='/v1/auth/agencies');
  assert.equal(request.options.method,'POST');
  assert.equal(request.options.credentials,'same-origin');
  assert.equal(request.options.cache,'no-store');
  assert.equal(request.options.redirect,'error');
  assert.deepEqual(JSON.parse(request.options.body),{displayName:'Northstar Claims',profile});
});

test('first-agency provisioning cannot run from demo, login-required, or existing membership sessions',async()=>{
  const demo=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async()=>json(503,{})});
  await demo.inspect();assert.equal((await demo.provisionFirstAgency('Demo Agency',profile)).ok,false);
  const loggedOut=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async()=>json(401,{})});
  await loggedOut.inspect();assert.equal((await loggedOut.provisionFirstAgency('Demo Agency',profile)).ok,false);
  const existing=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async url=>url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):json(200,{items:[agencyA],nextCursor:null})});
  await existing.inspect();assert.equal((await existing.provisionFirstAgency('Another Agency',profile)).ok,false);
});

test('first-agency provisioning handles conflicts and rejects malformed server responses without changing auth state',async()=>{
  const privateCanary='Synthetic private response detail';const conflict=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url,options={})=>url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):url.startsWith('/v1/auth/agencies?')?json(200,{items:[],nextCursor:null}):json(409,{detail:privateCanary})});
  await conflict.inspect();const result=await conflict.provisionFirstAgency('Northstar Claims',profile);assert.equal(result.ok,false);assert.match(result.error,/La agencia ya existe/);assert.equal(result.error.includes(privateCanary),false);assert.equal(conflict.snapshot.mode,'no-agencies');
  const malformed=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url,options={})=>url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):url.startsWith('/v1/auth/agencies?')?json(200,{items:[],nextCursor:null}):json(201,{agencyId:'not-a-uuid',membershipId:agencyB.membershipId,displayName:'Northstar Claims',role:'agency_admin',created:true})});
  await malformed.inspect();assert.equal((await malformed.provisionFirstAgency('Northstar Claims',profile)).ok,false);assert.equal(malformed.snapshot.mode,'error');assert.deepEqual(malformed.actorHeaders('admin-a'),{});
  const invalidCalls=[];const invalidProfile=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url)=>{invalidCalls.push(url);return url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):json(200,{items:[],nextCursor:null})}});
  await invalidProfile.inspect();const invalidResult=await invalidProfile.provisionFirstAgency('Northstar Claims',{...profile,brandColor:'transparent'});assert.equal(invalidResult.ok,false);assert.match(invalidResult.error,/perfil de agencia válido/);assert.ok(invalidCalls.every(url=>url!=='/v1/auth/agencies'));
});

test('selected agency profile is read with the verified tenant header and validated before use',async()=>{
  const requests=[];
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url,options={})=>{
    requests.push({url,options});
    if(url.endsWith('/session'))return json(200,{authenticated:true,purpose:'staff'});
    if(url.startsWith('/v1/auth/agencies?'))return json(200,{items:[agencyB],nextCursor:null});
    if(url==='/v1/agency/my-capabilities')return json(200,profileAccessCapabilities(agencyB.role));
    if(url==='/v1/agency')return json(200,agencyDetails);
    throw new Error(`Unexpected request ${url}`);
  }});
  await client.inspect();
  const result=await client.loadSelectedAgencyProfile();
  assert.equal(result.ok,true);
  assert.deepEqual(result.agency.companyProfile,agencyDetails.companyProfile);
  assert.equal(client.snapshot.agencyProfile.id,agencyB.agencyId);
  const request=requests.find(item=>item.url==='/v1/agency');assert.equal(request.options.method,'GET');assert.equal(request.options.credentials,'same-origin');assert.equal(request.options.cache,'no-store');assert.equal(request.options.redirect,'error');assert.deepEqual(request.options.headers,{'x-ocs-agency-id':agencyB.agencyId,'x-ocs-expected-membership-id':agencyB.membershipId});
});

test('agency profile read keeps hidden contact fields null and rejects cross-tenant or malformed profiles',async()=>{
  const masked={...agencyDetails,companyProfile:{...agencyDetails.companyProfile,contactEmail:null,contactPhone:null}};
  const agencyAMasked={...masked,id:agencyA.agencyId,displayName:agencyA.displayName};
  const accountingMembership={...agencyA,role:'accounting',roleLabel:'Accounting'};
  const makeClient=(response,membership=agencyA)=>createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async url=>url.endsWith('/session')?json(200,{authenticated:true,purpose:'staff'}):url.startsWith('/v1/auth/agencies?')?json(200,{items:[membership],nextCursor:null}):url==='/v1/agency/my-capabilities'?json(200,profileAccessCapabilities(membership.role)):json(200,response)});
  const accounting=makeClient(agencyAMasked,accountingMembership);await accounting.inspect();assert.equal((await accounting.loadSelectedAgencyProfile()).ok,true);assert.equal(accounting.snapshot.agencyProfile.companyProfile.contactEmail,null);
  const mismatched=makeClient({...agencyDetails,id:agencyB.agencyId});await mismatched.inspect();assert.equal((await mismatched.loadSelectedAgencyProfile()).ok,false);assert.equal(mismatched.snapshot.agencyProfile,null);
  const malformed=makeClient({...agencyDetails,companyProfile:{...agencyDetails.companyProfile,brandColor:'transparent'}},agencyB);await malformed.inspect();assert.equal((await malformed.loadSelectedAgencyProfile()).ok,false);assert.equal(malformed.snapshot.agencyProfile,null);
});

test('login navigation uses only the same-origin OIDC start route',async()=>{
  const destinations=[];
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign:value=>destinations.push(value)},fetchImpl:async()=>json(401,{})});
  await client.inspect();client.startLogin();
  assert.deepEqual(destinations,['/v1/auth/oidc/start']);
});

test('logout revokes the cookie session through the same-origin API and clears agency preference',async()=>{
  const storage=storageMock();
  const client=createStaffAuthSession({isDev:true,storage,location:{assign(){}},fetchImpl:async(url,options)=>{
    if(url.endsWith('/session'))return json(200,{authenticated:true,purpose:'staff'});
    if(url.startsWith('/v1/auth/agencies'))return json(200,{items:[agencyA],nextCursor:null});
    assert.equal(url,'/v1/auth/logout');assert.equal(options.method,'POST');assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
    return {status:204,ok:true};
  }});
  await client.inspect();
  assert.equal(storage.getItem('ocs-staff-active-agency-v1'),agencyA.agencyId);
  assert.equal(await client.logout(),true);
  assert.equal(client.snapshot.mode,'login-required');
  assert.equal(storage.getItem('ocs-staff-active-agency-v1'),null);
});

test('a session inspection that completes after logout cannot restore the old agency workspace',async()=>{
  let delayInspection=false;let releaseInspection;
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url)=>{
    if(url.endsWith('/session')){
      if(delayInspection)return new Promise(resolve=>{releaseInspection=()=>resolve(json(200,{authenticated:true,purpose:'staff'}))});
      return json(200,{authenticated:true,purpose:'staff'});
    }
    if(url.startsWith('/v1/auth/agencies'))return json(200,{items:[agencyA],nextCursor:null});
    if(url==='/v1/auth/logout')return {status:204,ok:true};
    throw new Error(`Unexpected request ${url}`);
  }});
  await client.inspect();
  assert.equal(client.snapshot.mode,'workspace-unavailable');

  delayInspection=true;
  const staleInspection=client.inspect();
  assert.equal(typeof releaseInspection,'function');
  assert.equal(await client.logout(),true);
  assert.equal(client.snapshot.mode,'login-required');

  releaseInspection();
  const inspected=await staleInspection;
  assert.equal(inspected.mode,'login-required');
  assert.deepEqual(client.actorHeaders('ignored'),{});
});

test('a session inspection cannot supersede a logout while its revocation is pending',async()=>{
  let releaseLogout;let sessionReads=0;
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url)=>{
    if(url.endsWith('/session')){sessionReads++;return json(200,{authenticated:true,purpose:'staff'})}
    if(url.startsWith('/v1/auth/agencies'))return json(200,{items:[agencyA],nextCursor:null});
    if(url==='/v1/auth/logout')return new Promise(resolve=>{releaseLogout=()=>resolve({status:204,ok:true})});
    throw new Error(`Unexpected request ${url}`);
  }});
  await client.inspect();
  const logout=client.logout();
  assert.equal(typeof releaseLogout,'function');
  const duringLogout=await client.inspect();
  assert.equal(duringLogout.mode,'workspace-unavailable');
  assert.equal(sessionReads,1,'inspection does not start another session read during revocation');

  releaseLogout();
  assert.equal(await logout,true);
  assert.equal(client.snapshot.mode,'login-required');
  assert.deepEqual(client.actorHeaders('ignored'),{});
});

test('a rejected logout releases the pending-operation guard for a later session inspection',async()=>{
  let failLogout=true;
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url)=>{
    if(url.endsWith('/session'))return json(200,{authenticated:true,purpose:'staff'});
    if(url.startsWith('/v1/auth/agencies'))return json(200,{items:[agencyA],nextCursor:null});
    if(url==='/v1/auth/logout'){
      if(failLogout)return json(503,{detail:'temporary failure'});
      return {status:204,ok:true};
    }
    throw new Error(`Unexpected request ${url}`);
  }});
  await client.inspect();
  assert.equal(await client.logout(),false);
  assert.equal(client.snapshot.mode,'error');
  failLogout=false;
  assert.equal((await client.inspect()).mode,'workspace-unavailable');
  assert.equal(await client.logout(),true);
  assert.equal(client.snapshot.mode,'login-required');
});

test('a pending inspection cannot undo a newer authorized agency selection',async()=>{
  let delayInspection=false;let releaseInspection;
  const client=createStaffAuthSession({isDev:true,storage:storageMock(),location:{assign(){}},fetchImpl:async(url)=>{
    if(url.endsWith('/session')){
      if(delayInspection)return new Promise(resolve=>{releaseInspection=()=>resolve(json(200,{authenticated:true,purpose:'staff'}))});
      return json(200,{authenticated:true,purpose:'staff'});
    }
    if(url.startsWith('/v1/auth/agencies'))return json(200,{items:[agencyA,agencyB],nextCursor:null});
    throw new Error(`Unexpected request ${url}`);
  }});
  await client.inspect();
  assert.equal(client.selectAgency(agencyA.agencyId),true);

  delayInspection=true;
  const staleInspection=client.inspect();
  assert.equal(typeof releaseInspection,'function');
  assert.equal(client.changeAgency(),true);
  assert.equal(client.selectAgency(agencyB.agencyId),true);
  releaseInspection();

  const inspected=await staleInspection;
  assert.equal(inspected.selectedAgency.agencyId,agencyB.agencyId);
  assert.deepEqual(client.actorHeaders('ignored'),{'x-ocs-agency-id':agencyB.agencyId});
});

test('non-development builds probe same-origin OIDC, fail closed when unavailable, and never attach demo actor headers',async()=>{
  const calls=[];
  const client=createStaffAuthSession({isDev:false,storage:storageMock(),location:{assign(){}},fetchImpl:async url=>{calls.push(url);return json(503,{})}});
  assert.equal(client.snapshot.mode,'pending');
  assert.equal((await client.inspect()).mode,'error');
  assert.deepEqual(calls,['/v1/auth/session']);
  assert.deepEqual(client.actorHeaders('admin-a'),{});

  const authUnavailable=createStaffAuthSession({isDev:true,allowDemoFallback:false,storage:storageMock(),location:{assign(){}},fetchImpl:async()=>json(503,{})});
  assert.equal((await authUnavailable.inspect()).mode,'error','an unavailable OIDC provider never falls back to demo when explicitly disabled');
  assert.deepEqual(authUnavailable.actorHeaders('admin-a'),{});
});
