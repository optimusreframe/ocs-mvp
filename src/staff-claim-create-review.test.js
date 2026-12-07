import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createStaffClaimCreateReview} from './staff-claim-create-review.js';
import {claimFixture} from './staff-client-claim-test-fixture.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
const fixture=()=>{const f=claimFixture(),doc=sourceDocument('en');let changes=0;const host=createStaffClaimCreateReview({...f.options,document:doc,onChange:()=>changes++});host.mount(doc.body);return{f,doc,host,get changes(){return changes}}};
const failure=status=>Object.assign(Error(),{status});
test('Legacy draft enters explicit shared review with no POST or journal until confirmation',async()=>{
 const {f,doc,host}=fixture();const draft=structuredClone(f.fields);draft.region=' fl ';
 assert.equal(await host.start(draft),true);assert.equal(f.calls.filter(c=>c[0]==='write').length,0);assert.equal(f.store.size,0);assert.equal(host.locked(),true);assert.equal(doc.activeElement.dataset.clientRelationFocus,'asset:confirm');
 draft.lossType='fire';assert.equal(host.writer.state.review.body.lossType,'water');assert.equal(host.writer.state.review.body.region,'FL');assert.equal(doc.body.querySelectorAll('em').length,0);
 assert.equal(await host.writer.confirm(),true);assert.equal(f.calls.filter(c=>c[0]==='write').length,1);assert.equal(host.writer.state.committed.record.id,f.row.id);assert.equal(host.locked(),false);host.dispose();
});
test('Legacy selected relationships beyond initial pages are loaded from current SDK before review',async()=>{
 const {f,host}=fixture(),original=f.api.readProperties;let pages=0;
 f.api.readProperties=async(...args)=>{pages++;const page=await original(...args);return args[1]?page:{items:[],nextCursor:'selected-next-page'}};
 assert.equal(await host.start(f.fields),true);assert.equal(pages,2);assert.equal(host.writer.state.review.proof.property.id,f.fields.propertyId);assert.equal(f.calls.filter(c=>c[0]==='write').length,0);host.dispose();
});
test('Lost response marker interoperates with Client360 and global reload never imports original fields',async()=>{
 const {f,doc,host}=fixture();await host.start(f.fields);f.hooks.write=()=>{throw failure(503)};assert.equal(await host.writer.confirm(),false);assert.ok(host.writer.state.marker);assert.equal(f.store.size,1);host.dispose();
 const restored=createStaffClaimCreateReview({...f.options,document:doc});restored.mount(doc.body);assert.equal(restored.active(),true);assert.equal(restored.writer.state.form,null);assert.equal(restored.writer.state.canRetry,false);assert.equal(await restored.start(f.fields),false);assert.equal(await restored.writer.recover(),false);assert.equal(restored.writer.state.message,'unknown');assert.equal(await restored.writer.recover('fence'),true);assert.equal(f.calls.filter(c=>c[0]==='write').length,1);assert.equal(f.store.size,0);restored.dispose();
});
test('Owner changes while loading current choices cannot leave a usable review or dispatch a Claim',async()=>{
 const {f,host}=fixture();let release,entered;const gate=new Promise(r=>release=r),seen=new Promise(r=>entered=r);f.hooks.parent=async()=>{entered();await gate};const pending=host.start(f.fields);await seen;f.replace();release();assert.equal(await pending,false);assert.equal(host.current(),false);assert.equal(host.writer.state.review,null);assert.equal(f.calls.filter(c=>c[0]==='write').length,0);host.dispose();
});
test('Shared review supports ENES drafts and discard, rejects stale actions, and preserves focus across gate replacement',async()=>{
 const {f,doc,host}=fixture();await host.start(f.fields);const finish=host.beginRender();const other=doc.createElement('section');doc.body.replaceChildren(other);host.mount(other);assert.equal(finish(),true);assert.equal(doc.activeElement.dataset.clientRelationFocus,'asset:confirm');
 assert.equal(host.writer.back(),true);doc.documentElement.lang='es';host.mount(other);assert.deepEqual(host.writer.state.form.fields,{...f.fields});assert.equal(host.writer.close(),true);assert.equal(host.active(),false);host.dispose();assert.equal(await host.start(f.fields),false);
});
test('Global and contextual entrypoints have a single final reviewed consumer and no legacy direct Claim POST',()=>{
 const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8'),body=source.match(/async function saveStaffClaimCreation\(form\)\{([\s\S]*?)\n\}/)?.[1];assert.ok(body);assert.match(body,/ensureStaffClaimCreateReview/);assert.match(body,/host.start\(staffClaimCreate.values\)/);assert.doesNotMatch(body,/createClaim|prepareClaimCreateRetry/);
 assert.match(source,/async function openStaffClaimCreateForClient/);assert.match(source,/async function createStaffClaimCreateClient/);assert.match(source,/async function createStaffClaimCreateRelationship/);assert.match(source,/await ensureStaffClaimCreateReview\(\);if\(generation!==staffClaimCreate.generation\)return/);
});
test('Optional Mortgage preparation stays outside the Claim form and is never imported as Claim fields',async()=>{
 const {renderStaffClaimCreateFields}=await import('./staff-claim-create-fields.js'),doc=sourceDocument('en');let nested=0;
 const form=renderStaffClaimCreateFields({document:doc,staffClaimCreate:{properties:[],policies:[],policyholders:[],values:{},customFields:[]},staffCanAssign:false,renderStaffClaimCreateMortgageSection:()=>{nested++;const mortgage=doc.createElement('input');mortgage.name='mortgageLenderName';mortgage.required=true;return mortgage}});
 assert.equal(nested,0);assert.equal([...form.querySelectorAll('input')].some(n=>n.name==='mortgageLenderName'),false);
 const view=readFileSync(new URL('./staff-claim-create-view.js',import.meta.url),'utf8');assert.match(view,/section.append\(renderStaffClaimCreateMortgageSection\(\)\);\s*const claimFields=renderStaffClaimCreateFields/);
});
test('Portfolio sibling reads cannot replace an active Claim review and the gate makes sibling regions inert',async()=>{
 const {loadStaffClaimsPageWithContext}=await import('./staff-portfolio-loader.js');let reads=0;await loadStaffClaimsPageWithContext({staffClaimCreateReview:{locked:()=>true},get staffAuthSession(){reads++;throw Error('must not read')}});assert.equal(reads,0);
 const view=readFileSync(new URL('./staff-auth-gate-view.js',import.meta.url),'utf8');assert.match(view,/if\(context.staffClaimCreateReview\?\.locked\(\)\)\{for\(const child of body.children\)\{if\(!child.querySelector\?\.\('\[data-staff-claim-create-review\]'\)\)child.inert=true/);
});
test('Confirmed creation refreshes the current portfolio without clearing the recovery host and rejects stale refresh results',async()=>{
 const {refreshStaffPortfolioAfterClaimCreate}=await import('./staff-portfolio-loader.js');
 for(const change of[false,true]){const auth={mode:'workspace-unavailable',selectedAgency:{agencyId:'synthetic-agency',membershipId:'synthetic-member',role:'adjuster'}},original={items:[]},fresh={items:[{id:'synthetic-claim'}]},ctx={staffAuthSession:{snapshot:auth},staffClaimsView:'list',staffClaimsPage:original,staffClaimsPageReadIdentity:{},staffClaimsCursors:[null],staffClaimsColumns:[],staffClaimsQuery:'',staffClaimsStatus:'',staffClaimsSort:'updated_desc',staffClaimsClientFilter:null};let active=true,queries=0;
 const api={async readCapabilitiesSnapshot(){return{role:'adjuster',capabilities:['claims.read'],accessPolicyVersion:1}},async list(filters){queries++;assert.equal(filters.cursor,null);if(change)active=false;return fresh}};
 assert.equal(await refreshStaffPortfolioAfterClaimCreate(ctx,api,()=>active),!change);assert.equal(queries,1);assert.equal(ctx.staffClaimsPage,change?original:fresh);
 }
});
test('Confirmed creation never installs a held page after claims.read revocation or access-policy change',async()=>{
 const {refreshStaffPortfolioAfterClaimCreate}=await import('./staff-portfolio-loader.js');
 for(const revisionChange of[false,true]){const auth={mode:'workspace-unavailable',selectedAgency:Object.freeze({agencyId:'synthetic-agency',membershipId:'synthetic-member',role:'adjuster'})},original={items:[{private:true}]},fresh={items:[{id:'held-synthetic-claim'}]},ctx={staffAuthSession:{snapshot:auth},staffClaimsView:'list',staffClaimsPage:original,staffClaimsPageReadIdentity:{current:()=>true},staffClaimsCursors:[null,'retry-cursor'],staffClaimsColumns:[],staffClaimsQuery:'Synthetic',staffClaimsStatus:'open',staffClaimsSort:'updated_desc',staffClaimsClientFilter:null,staffCapabilitiesVerified:true,staffClaimsCanWrite:true,staffClientsCanRead:true,staffClientsCanWrite:true,staffCanAssign:true};let snapshots=0,reads=0;
  const api={async readCapabilitiesSnapshot(){snapshots++;return{role:'adjuster',capabilities:!revisionChange&&snapshots>1?['claims.write']:['claims.read','claims.write'],accessPolicyVersion:revisionChange&&snapshots>1?2:1}},async list(){reads++;return fresh}};
  await assert.rejects(refreshStaffPortfolioAfterClaimCreate(ctx,api,()=>true),error=>error.status===403);
  assert.equal(reads,1);assert.equal(snapshots,2);assert.equal(ctx.staffClaimsPage,null);assert.equal(ctx.staffClaimsPageReadIdentity,null);assert.equal(ctx.staffCapabilitiesVerified,false);assert.equal(ctx.staffClaimsCanWrite,false);assert.equal(ctx.staffClientsCanRead,false);assert.equal(ctx.staffClientsCanWrite,false);assert.equal(ctx.staffCanAssign,false);assert.deepEqual(ctx.staffClaimsCursors,[null,'retry-cursor']);assert.equal(ctx.staffClaimsQuery,'Synthetic');assert.match(ctx.staffClaimsError,/autorizar/);
 }
});
test('Confirmed creation retires the previous page when permission or list verification fails',async()=>{
 const {refreshStaffPortfolioAfterClaimCreate}=await import('./staff-portfolio-loader.js');
 for(const phase of['snapshot','list'])for(const status of[401,403,404]){const auth={mode:'workspace-unavailable',selectedAgency:Object.freeze({agencyId:'synthetic-agency',membershipId:'synthetic-member',role:'adjuster'})},ctx={staffAuthSession:{snapshot:auth},staffClaimsView:'list',staffClaimsPage:{items:[{private:true}]},staffClaimsPageReadIdentity:{current:()=>true},staffClaimsCursors:[null,'retry-cursor'],staffClaimsColumns:[],staffClaimsQuery:'Synthetic',staffClaimsStatus:'open',staffClaimsSort:'updated_desc',staffClaimsClientFilter:null,staffCapabilitiesVerified:true,staffClaimsCanWrite:true,staffClientsCanRead:true,staffClientsCanWrite:true,staffCanAssign:true};let reads=0;
  const api={async readCapabilitiesSnapshot(){if(phase==='snapshot')throw Object.assign(Error('Synthetic authority failure'),{status});return{role:'adjuster',capabilities:['claims.read'],accessPolicyVersion:1}},async list(){reads++;throw Object.assign(Error('Synthetic page failure'),{status})}};
  await assert.rejects(refreshStaffPortfolioAfterClaimCreate(ctx,api,()=>true),error=>error.status===status);
  assert.equal(reads,phase==='snapshot'?0:1);assert.equal(ctx.staffClaimsPage,null);assert.equal(ctx.staffClaimsPageReadIdentity,null);assert.equal(ctx.staffCapabilitiesVerified,false);assert.equal(ctx.staffClaimsCanWrite,false);assert.equal(ctx.staffClientsCanRead,false);assert.equal(ctx.staffClientsCanWrite,false);assert.equal(ctx.staffCanAssign,false);assert.deepEqual(ctx.staffClaimsCursors,[null,'retry-cursor']);assert.equal(ctx.staffClaimsQuery,'Synthetic');assert.match(ctx.staffClaimsError,/autorizar/);
 }
});
test('Actual contextual entrypoint survives the portfolio reset clearing the old profile and fences a replacement generation',async()=>{
 const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8'),body=source.match(/async function openStaffClaimCreateForClient\(clientId\)\{([\s\S]*?)\n\}/)?.[1];assert.ok(body);
 for(const replaced of[false,true]){const run=new Function('replaced',`
 let staffClaimRelatedPreparation=null,staffClaimClientIntake=null,staffClaimDetailReadIdentity=null,staffAuthSession={snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId:'synthetic-agency'}}},staffClientProfile={id:'synthetic-client',status:'active',displayName:'Synthetic <em>Client</em>',version:1},staffClientsCanRead=true,staffClaimsCanWrite=true,staffCapabilitiesVerified=true,staffClaimsGeneration=4,staffClaimsView='detail',staffClaimsQuery='',staffClaimsStatus='',staffClaimsDetail={},staffClaimsError='',staffClaimCreate={generation:2,open:false,clients:[],error:''};let selected=null;
 const renderStaffAuthGate=()=>{};const loadStaffClaimsPage=async()=>{staffClaimsGeneration+=replaced?2:1;staffClientProfile=null};const openStaffClaimCreate=async()=>{staffClaimCreate={generation:staffClaimCreate.generation+1,open:true,clients:[],error:''}};const loadStaffClaimCreateClient=async id=>{selected=id;staffClaimCreate.clientId=id};
 async function openStaffClaimCreateForClient(clientId){${body}}
 return {open:()=>openStaffClaimCreateForClient('synthetic-client'),get selected(){return selected},get state(){return staffClaimCreate}};
 `)(replaced);await run.open();assert.equal(run.selected,replaced?null:'synthetic-client');if(!replaced)assert.equal(run.state.clients[0].displayName,'Synthetic <em>Client</em>');}
});
