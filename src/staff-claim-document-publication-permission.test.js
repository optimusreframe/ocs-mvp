import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('./staff-claim-document-panel.js',import.meta.url),'utf8');
const deniedPolicyholderRead=source.match(/function redactDeniedPolicyholderRead\(message\) \{[\s\S]*?\n  \}/)?.[0]??'';
const deniedPublication=source.match(/function redactDeniedPublication\(message\) \{[\s\S]*?\n  \}/)?.[0]??'';
const handleDeniedPublication=source.match(/async function handleDeniedPublication\(message\) \{[\s\S]*?\n  \}/)?.[0]??'';
const loadPolicyholders=source.match(/async function loadPolicyholders\(cursor = null\) \{[\s\S]*?\n  \}/)?.[0]??'';
const changePublication=source.match(/async function changePublication\(item, visibility, policyholderId\) \{[\s\S]*?\n  \}/)?.[0]??'';
const claimId='claim-publication-a',clientId='client-publication-a',document={id:'document-publication-a',fileName:'estimate.pdf'};

function makeRunner(client,load=async()=>{}){
  const state={capabilities:['documents.read','documents.publish','clients.read'],policyholders:[{id:'old-holder'}],policyholdersLoaded:true,policyholderCursor:'old-cursor',policyholderLoading:false,publicationDocument:document.id,busy:false,error:'',message:''};
  const run=new Function('client','state','load','render','globalThis','t','onAuthError',`
const familyBusy=()=>false,intakeBusy=()=>false,artifactBusy=()=>false,metadataBusy=()=>false,artifacts=null;

    let policyholderGeneration=0,disposed=false;
    const claimId='${claimId}',clientId='${clientId}';
    const onDocumentsChanged=()=>{};
    const linkedPolicyholderIds=new Set(['holder-linked-a']);
    const hasCapability=capability=>state.capabilities.includes(capability);
    function redactDocumentReadState(){}
    function handleUnauthorized(){}
    ${deniedPolicyholderRead}
    ${deniedPublication}
    ${handleDeniedPublication}
    ${loadPolicyholders}
    ${changePublication}
    return {loadPolicyholders,changePublication,get state(){return state},revokePublication(){state.capabilities=state.capabilities.filter(value=>value!=='documents.publish')},revokeClientRead(){state.capabilities=state.capabilities.filter(value=>value!=='clients.read')}};
  `)(client,state,load,()=>{}, {confirm:()=>true},value=>value,()=>{});
  return {run,state};
}

test('late policyholder page is discarded after documents.publish is revoked',async()=>{
  let resolvePage;const pendingPage=new Promise(resolve=>{resolvePage=resolve});
  const {run,state}=makeRunner({readPolicyholders:()=>pendingPage});state.policyholders=[];state.policyholdersLoaded=false;state.policyholderCursor=null;
  const pending=run.loadPolicyholders();run.revokePublication();resolvePage({items:[{id:'holder-linked-a',displayName:'Synthetic Holder'}],nextCursor:null});await pending;
  assert.deepEqual(state.policyholders,[]);assert.equal(state.policyholderCursor,null);assert.equal(state.policyholderLoading,false);
});

test('policyholder read 403 clears the linked target and both capabilities required for publication setup',async()=>{
  const denied=Object.assign(new Error('Policyholder read denied.'),{status:403});
  const {run,state}=makeRunner({async readPolicyholders(){throw denied}});state.policyholders=[{id:'holder-linked-a'}];
  await run.loadPolicyholders();
  assert.equal(state.capabilities.includes('clients.read'),false);assert.equal(state.capabilities.includes('documents.publish'),false);
  assert.deepEqual(state.policyholders,[]);assert.equal(state.policyholderCursor,null);assert.equal(state.publicationDocument,'');assert.match(state.error,/read denied/i);
});

test('publication 403 removes only publish capability and retains read-only document access',async()=>{
  const denied=Object.assign(new Error('Portal publication denied.'),{status:403});let reloads=0;
  const client={async setClaimDocumentPublication(){throw denied}};const {run,state}=makeRunner(client,async()=>{reloads++});
  await run.changePublication(document,'customer','holder-linked-a');
  assert.equal(state.capabilities.includes('documents.publish'),false);assert.equal(state.capabilities.includes('documents.read'),true);
  assert.equal(state.capabilities.includes('clients.read'),true);assert.equal(state.publicationDocument,'');assert.deepEqual(state.policyholders,[]);
  assert.match(state.error,/publication denied/i);assert.equal(reloads,1);assert.equal(state.busy,false);
});

test('authorized portal publication keeps explicit confirmation and refreshes the document projection',async()=>{
  const calls=[];const client={async setClaimDocumentPublication(...args){calls.push(args)}};let reloads=0;
  const {run,state}=makeRunner(client,async()=>{reloads++});
  await run.changePublication(document,'customer','holder-linked-a');
  assert.deepEqual(calls,[[claimId,document,{visibility:'customer',policyholderId:'holder-linked-a',confirmed:true}]]);
  assert.equal(reloads,1);assert.match(state.message,/compartido con el titular/);assert.equal(state.publicationDocument,'');assert.equal(state.busy,false);
});
