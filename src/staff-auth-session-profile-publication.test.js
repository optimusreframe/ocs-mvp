import {profileAccessCapabilities} from './staff-auth-profile-access-test-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaffAuthSession } from './staff-auth-session.js';
const agency = { agencyId:'d2320000-0000-4000-8000-000000000001', membershipId:'d2320000-0000-4000-8000-000000000002', displayName:'Synthetic agency', role:'agency_admin' };
const profile = version => ({ id:agency.agencyId,displayName:agency.displayName,status:'active',timeZone:'America/New_York',settingsVersion:version,companyProfile:{legalName:'Synthetic legal '+version,contactEmail:'synthetic@example.invalid',contactPhone:'+1 407 555 0144',city:'Orlando',website:'https://synthetic.example.invalid',licensedStates:['FL'],brandColor:'#335577'} });
const json = (status,body) => ({ status,ok:status>=200&&status<300,json:async()=>body });
const deferred = () => { let resolve; const promise=new Promise(r=>{resolve=r}); return {promise,resolve}; };
async function fixture(role='agency_admin') {
 const calls=[],hooks={},values=new Map();
 const client=createStaffAuthSession({storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},location:{assign(){}},fetchImpl:async path=>{calls.push(path);if(path==='/v1/auth/session')return hooks.session?hooks.session():json(200,{authenticated:true,purpose:'staff'});if(path==='/v1/auth/agencies?limit=100')return json(200,{items:[{...agency,role}],nextCursor:null});if(path==='/v1/agency/my-capabilities')return json(200,profileAccessCapabilities(role));if(path==='/v1/agency'){hooks.entered?.();return hooks.read?hooks.read():json(200,profile(1));}if(path==='/v1/auth/logout')return hooks.logout?hooks.logout():json(204);throw Error('Unexpected synthetic auth path');}});
 await client.inspect();assert.equal(client.snapshot.mode,'workspace-unavailable');return{client,calls,hooks,owner:client.snapshot.selectedAgency};
}
test('current validated profile metadata updates header cache without IO or identity changes',async()=>{
 const f=await fixture(),count=f.calls.length,identities=f.client.snapshot.agencies;assert.equal(f.client.acceptSelectedAgencyProfile(profile(2),f.owner,()=>true),true);
 assert.equal(f.client.snapshot.agencyProfile.settingsVersion,2);assert.equal(f.client.snapshot.selectedAgency,f.owner);assert.deepEqual(f.client.snapshot.agencies,identities);assert.equal(f.calls.length,count);assert.equal(f.client.snapshot.mode,'workspace-unavailable');
 const input=profile(3);assert.equal(f.client.acceptSelectedAgencyProfile(input,f.owner,()=>true),true);input.companyProfile.legalName='Changed externally';assert.equal(f.client.snapshot.agencyProfile.companyProfile.legalName,'Synthetic legal 3');
});
test('equal profile is idempotent; older or conflicting equal metadata never overwrites cache',async()=>{
 const f=await fixture();f.client.acceptSelectedAgencyProfile(profile(3),f.owner,()=>true);const snapshot=f.client.snapshot;assert.equal(f.client.acceptSelectedAgencyProfile(profile(3),f.owner,()=>true),true);assert.equal(f.client.snapshot,snapshot);
 assert.equal(f.client.acceptSelectedAgencyProfile(profile(2),f.owner,()=>true),false);const conflict=profile(3);conflict.companyProfile.legalName='Unversioned conflict';assert.equal(f.client.acceptSelectedAgencyProfile(conflict,f.owner,()=>true),false);assert.equal(f.client.snapshot,snapshot);
});
test('publication and clear require exact captured owner and current boolean proof',async()=>{
 const f=await fixture();for(const proof of[undefined,()=>false,()=>{throw Error('Synthetic stale')},()=>1]){assert.equal(f.client.acceptSelectedAgencyProfile(profile(2),f.owner,proof),false);assert.equal(f.client.clearSelectedAgencyProfile(f.owner,proof),false)}
 assert.equal(f.client.acceptSelectedAgencyProfile(profile(2),{...f.owner},()=>true),false);assert.equal(f.client.snapshot.agencyProfile,null);
});
test('reinspection replaces owner; old profile callbacks cannot publish or clear',async()=>{
 const f=await fixture();await f.client.inspect();const fresh=f.client.snapshot.selectedAgency;assert.notEqual(fresh,f.owner);assert.equal(f.client.acceptSelectedAgencyProfile(profile(2),fresh,()=>true),true);
 assert.equal(f.client.acceptSelectedAgencyProfile(profile(3),f.owner,()=>true),false);assert.equal(f.client.clearSelectedAgencyProfile(f.owner,()=>true),false);assert.equal(f.client.snapshot.agencyProfile.settingsVersion,2);
});
test('profile DTO validation rejects foreign agency, invalid name, invalid color and extra private fields',async()=>{
 const f=await fixture();const rows=[{...profile(2),id:agency.membershipId},{...profile(2),displayName:' Invalid name '},{...profile(2),companyProfile:{...profile(2).companyProfile,brandColor:'url(https://invalid)'}},{...profile(2),companyProfile:{...profile(2).companyProfile,secret:'invalid'}},{...profile(2),settingsVersion:0}];for(const row of rows)assert.equal(f.client.acceptSelectedAgencyProfile(row,f.owner,()=>true),false);assert.equal(f.client.snapshot.agencyProfile,null);
});
test('non-admin metadata cannot adopt corporate contact data',async()=>{
 const f=await fixture('adjuster');assert.equal(f.client.acceptSelectedAgencyProfile(profile(2),f.owner,()=>true),false);const masked=profile(2);masked.companyProfile.contactEmail=null;masked.companyProfile.contactPhone=null;assert.equal(f.client.acceptSelectedAgencyProfile(masked,f.owner,()=>true),true);
});
test('a late HTTP profile read cannot overwrite metadata adopted by a newer guarded read',async()=>{
 const f=await fixture(),gate=deferred(),entered=deferred();f.hooks.entered=entered.resolve;f.hooks.read=()=>({status:200,ok:true,json:()=>gate.promise});const old=f.client.loadSelectedAgencyProfile();await entered.promise;f.client.acceptSelectedAgencyProfile(profile(3),f.owner,()=>true);gate.resolve(profile(1));assert.equal((await old).ok,false);assert.equal(f.client.snapshot.agencyProfile.settingsVersion,3);
});
test('clearing profile invalidates pending HTTP read and does not perform an automatic reload',async()=>{
 const f=await fixture();f.client.acceptSelectedAgencyProfile(profile(2),f.owner,()=>true);const gate=deferred(),entered=deferred();f.hooks.entered=entered.resolve;f.hooks.read=()=>({status:200,ok:true,json:()=>gate.promise});const pending=f.client.loadSelectedAgencyProfile();await entered.promise;const count=f.calls.length;assert.equal(f.client.clearSelectedAgencyProfile(f.owner,()=>true),true);gate.resolve(profile(2));assert.equal((await pending).ok,false);assert.equal(f.client.snapshot.agencyProfile,null);assert.equal(f.calls.length,count);
 f.hooks.read=()=>json(200,profile(3));assert.equal((await f.client.loadSelectedAgencyProfile()).ok,true);assert.equal(f.client.snapshot.agencyProfile.settingsVersion,3);
});
test('concurrent HTTP reads publish only the current request',async()=>{
 const f=await fixture(),gate=deferred(),entered=deferred();f.hooks.entered=entered.resolve;let n=0;f.hooks.read=()=>++n===1?{status:200,ok:true,json:()=>gate.promise}:json(200,profile(4));const old=f.client.loadSelectedAgencyProfile();await entered.promise;assert.equal((await f.client.loadSelectedAgencyProfile()).ok,true);gate.resolve(profile(1));assert.equal((await old).ok,false);assert.equal(f.client.snapshot.agencyProfile.settingsVersion,4);
});
test('signed out mode never accepts or clears profile metadata',async()=>{
 const f=await fixture();assert.equal(await f.client.logout(),true);assert.equal(f.client.acceptSelectedAgencyProfile(profile(2),f.owner,()=>true),false);assert.equal(f.client.clearSelectedAgencyProfile(f.owner,()=>true),false);assert.equal(f.client.snapshot.agencyProfile,null);
});

test('canonical agency rename adopts newer verified presentation without replacing membership owner or accepting older labels',async()=>{const f=await fixture(),owner=f.owner,identities=f.client.snapshot.agencies;assert.equal(f.client.acceptSelectedAgencyProfile({...profile(2),displayName:'Synthetic renamed agency'},owner,()=>true),true);assert.equal(f.client.snapshot.selectedAgency,owner);assert.deepEqual(f.client.snapshot.agencies,identities);assert.equal(f.client.snapshot.agencyProfile.displayName,'Synthetic renamed agency');assert.equal(f.client.acceptSelectedAgencyProfile({...profile(2),displayName:'Conflicting same version'},owner,()=>true),false);assert.equal(f.client.acceptSelectedAgencyProfile(profile(1),owner,()=>true),false);assert.equal(f.client.snapshot.agencyProfile.displayName,'Synthetic renamed agency');});

test('only verified profile publication and clearing retain portfolio snapshot continuity',async()=>{
 const f=await fixture(),first=f.client.snapshot;
 assert.equal(f.client.sharesCurrentIdentitySnapshot(first,first),true);
 assert.equal(f.client.acceptSelectedAgencyProfile(profile(2),f.owner,()=>true),true);
 const published=f.client.snapshot;
 assert.notEqual(published,first);
 assert.equal(f.client.sharesCurrentIdentitySnapshot(first,published),true);
 assert.equal(f.client.clearSelectedAgencyProfile(f.owner,()=>true),true);
 const cleared=f.client.snapshot;
 assert.equal(f.client.sharesCurrentIdentitySnapshot(published,cleared),true);
 assert.equal(f.client.sharesCurrentIdentitySnapshot(cleared,{...cleared}),false);
 await f.client.inspect();
 const renewed=f.client.snapshot;
 assert.equal(f.client.sharesCurrentIdentitySnapshot(cleared,renewed),false);
 assert.equal(f.client.sharesCurrentIdentitySnapshot(renewed,renewed),true);
});

test('session reinspection retires the old identity before its response arrives',async()=>{
 const f=await fixture(),old=f.client.snapshot,waiting=deferred();
 f.hooks.session=()=>waiting.promise;
 const pending=f.client.inspect();
 assert.equal(f.client.snapshot,old);
 assert.equal(f.client.isCurrentIdentitySnapshot(old),false);
 assert.equal(f.client.sharesCurrentIdentitySnapshot(old,old),false);
 assert.equal(f.client.acceptSelectedAgencyProfile(profile(2),f.owner,()=>true),false);
 assert.equal(f.client.snapshot,old);
 waiting.resolve(json(401,{}));
 await pending;
 assert.equal(f.client.snapshot.mode,'login-required');
 assert.equal(f.client.isCurrentIdentitySnapshot(f.client.snapshot),true);
 assert.equal(f.client.sharesCurrentIdentitySnapshot(old,f.client.snapshot),false);
});

test('logout immediately retires the old identity while its request is pending',async()=>{
 const f=await fixture(),old=f.client.snapshot,waiting=deferred();
 f.hooks.logout=()=>waiting.promise;
 const pending=f.client.logout();
 assert.equal(f.client.snapshot,old);
 assert.equal(f.client.isCurrentIdentitySnapshot(old),false);
 assert.equal(f.client.sharesCurrentIdentitySnapshot(old,old),false);
 waiting.resolve(json(204,{}));
 assert.equal(await pending,true);
 assert.equal(f.client.snapshot.mode,'login-required');
 assert.equal(f.client.isCurrentIdentitySnapshot(f.client.snapshot),true);
});
