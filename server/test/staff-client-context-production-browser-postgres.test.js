import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {seedHome} from './staff-home-browser-pg-data.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);

test('Cliente360 opens authorized document, note and activity sources, restores the filtered page and discards superseded reads',{timeout:210000},async t=>{
  const {page,session,origin,events,fixture,holdRead,errors,external,bundle,hashes,reserveReadWindow}=await createStaffBrowserFixture(t,evidence);
  const {sources,events:activity,hidden}=await seedHome(session);
  const a=ids.client,b=randomUUID(),policyFile=randomUUID(),term='Synthetic context directory';
  const caps=['clients.read','claims.read','documents.read','notes.read','activity.read'];
  const access=allowed=>admin.query("UPDATE agency_role_capabilities SET capabilities=$2,version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency,allowed]);
  const mortgage=mode=>admin.query("UPDATE agency_access_policies SET mortgage_visibility=$2,version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency,mode]);
  await access(caps);await mortgage('hidden');
  await admin.query('UPDATE clients SET display_name=$2,created_by=$3 WHERE id=$1',[a,term+' A',session.principalId]);
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,$3,'active',$4)",[b,ids.agency,term+' B',session.principalId]);
  await admin.query("INSERT INTO documents(id,agency_id,client_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by) VALUES($1,$2,$3,'policy_source','Synthetic direct policy.pdf','application/pdf','internal','not_uploaded','metadata_only','internal',$4)",[policyFile,ids.agency,b,session.principalId]);

  const dir=(key,id)=>page.locator('[data-staff-directory-'+key+(id?'="'+id+'"':'')+']');
  async function activate(control){
    await control.waitFor();
    for(let i=0;i<100;i++){
      if(await control.evaluate(node=>node===document.activeElement)){
        assert.ok(await control.evaluate(node=>{const r=node.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight&&r.left>=0&&r.right<=innerWidth;}),'focused control is visible at 320px');
        await page.keyboard.press('Enter');return;
      }
      await page.keyboard.press('Tab');
    }
    assert.fail('Expected a keyboard-accessible control: '+control);
  }
  async function profile(id){
    await page.goto(origin);await activate(dir('open'));
    await dir('search').fill(term);await dir('search').press('Enter');await activate(dir('client',id));await dir('profile',id).waitFor();
  }
  async function tab(kind){await activate(dir('tab',kind));await page.waitForFunction(k=>document.querySelector('[data-staff-directory-tab="'+k+'"]')?.getAttribute('aria-pressed')==='true',kind);}
  async function open(row,id,text,endpoint){
    const start=events.length;await activate(dir('source',row));const detail=dir('source-detail',id);await detail.waitFor();
    assert.ok((await detail.innerText()).includes(text));assert.ok(await detail.locator('h3').evaluate(n=>n===document.activeElement));
    assert.ok(events.slice(start).some(e=>e.path===endpoint&&e.status===200));
  }
  async function back(row){
    await activate(dir('back-context'));await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectorySource===id,row);
  }
  const empty=async()=>{assert.ok((await page.locator('body').innerText()).includes('No hay registros para esta selección.'));assert.equal(await dir('related').count(),0);};
  const docPath='/v1/claims/'+ids.claim+'/documents/'+sources.document;
  const notePath='/v1/claims/'+ids.claim+'/notes/'+sources.claim_note;
  const directPath='/v1/clients/'+b+'/policy-documents/'+policyFile;
  await profile(a);await tab('documents');await dir('relation-status').selectOption('metadata_only');await dir('related-next').waitFor();
  assert.equal(await dir('source',sources.document).count(),0);
  assert.ok(!(await page.locator('body').innerText()).includes('PRIVATE hidden.pdf'));
  await activate(dir('related-next'));assert.match(await dir('related',sources.document).innerText(),/Interno/);await open(sources.document,sources.document,'T2339 exact source.pdf',docPath);
  await back(sources.document);assert.equal(await dir('relation-status').inputValue(),'metadata_only');assert.ok(await dir('related-previous').isVisible());
  assert.ok(!(await page.locator('body').innerText()).includes('PRIVATE hidden.pdf'));
  await tab('notes');assert.ok(!(await page.locator('body').innerText()).includes('PRIVATE hidden note'));
  await open(sources.claim_note,sources.claim_note,'T2339 permitted source note body',notePath);await back(sources.claim_note);
  const noteEvent=activity.find(e=>e.kind==='claim_note').id;
  await tab('activity');for(const id of hidden)assert.equal(await dir('related',id).count(),0);
  assert.match(await dir('related',noteEvent).innerText(),/Éxito/);await open(noteEvent,sources.claim_note,'T2339 permitted source note body',notePath);await back(noteEvent);

  await profile(b);await tab('notes');await empty();await tab('activity');await empty();await tab('documents');await empty();
  await mortgage('visible');await access(['clients.read','documents.read']);await profile(b);await tab('documents');
  assert.equal(await dir('tab','activity').count(),0);assert.equal(await dir('tab','notes').count(),0);
  await open(policyFile,policyFile,'Synthetic direct policy.pdf',directPath);await back(policyFile);

  await access(caps);await reserveReadWindow(120);await profile(a);await tab('notes');
  const delayed=holdRead(notePath);await activate(dir('source',sources.claim_note));assert.equal(await delayed.received,200);
  try{await activate(dir('back-list'));await activate(dir('client',b));await tab('documents');await open(policyFile,policyFile,'Synthetic direct policy.pdf',directPath);}
  finally{delayed.release();}
  await back(policyFile);assert.equal(await dir('source-detail',sources.claim_note).count(),0);
  async function watchForStaleText(text){
    await page.evaluate(value=>{
      window.contextWatcher?.disconnect();window.contextLeaked=false;
      window.contextWatcher=new MutationObserver(records=>{
        for(const change of records)for(const node of change.addedNodes){
          if(node.textContent?.includes(value))window.contextLeaked=true;
        }
      });
      window.contextWatcher.observe(document.body,{childList:true,subtree:true});
    },text);
  }
  await profile(a);await tab('notes');
  async function discardChangedSource(change,expectedStatus){
    const held=holdRead(notePath);await activate(dir('source',sources.claim_note));assert.equal(await held.received,200);
    await watchForStaleText('T2339 permitted source note body');
    try{await change();assert.equal((await session.request(notePath)).status,expectedStatus);}finally{held.release();}
    await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));
    assert.equal(await page.evaluate(()=>window.contextLeaked),false);assert.ok(!(await page.locator('body').innerText()).includes('T2339 permitted source note body'));
  }
  await discardChangedSource(()=>access(caps.filter(cap=>cap!=='notes.read')),403);
  await access(caps);await profile(a);await tab('notes');
  const classify=value=>admin.query('UPDATE claim_notes SET classification=$2,version=version+1 WHERE id=$1',[sources.claim_note,value]);
  await discardChangedSource(()=>classify('restricted'),404);
  await classify('internal');await profile(a);
  const notesList='/v1/clients/'+a+'/notes',listOffset=events.length,oldList=holdRead(notesList);
  await activate(dir('tab','notes'));assert.equal(await oldList.received,200);
  await watchForStaleText('T2339 exact source note');
  try{await classify('restricted');}finally{oldList.release();}
  await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));
  assert.equal(await page.evaluate(()=>window.contextLeaked),false,'A reclassified note title must never be painted');
  assert.ok(!(await page.locator('body').innerText()).includes('T2339 exact source note'));
  assert.ok(events.slice(listOffset).filter(e=>e.path===notesList&&e.status===200).length>=2);
  await classify('internal');await profile(a);await tab('notes');
  await discardChangedSource(()=>admin.query('UPDATE claims SET assignee_membership_id=NULL,created_by=$2,version=version+1 WHERE id=$1',[ids.claim,ids.actor]),404);
  await profile(b);await tab('documents');await open(policyFile,policyFile,'Synthetic direct policy.pdf',directPath);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.ok(events.every(e=>e.method==='GET'&&!/extract|portal|\/content$/.test(e.path)));
  assert.equal(fixture.providerCalls,0);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  await writeFile(path.join(evidence,'client-context-verified.json'),JSON.stringify({bundle,hashes,viewport:320,reads:events.length,
    secondPageDocument:sources.document,restoredFilter:'metadata_only',restoredSourceFocus:true,note:sources.claim_note,
    activityEvent:noteEvent,exactNoteSource:true,hiddenRestrictedRows:true,emptyClaimlessNotesAndActivity:true,
    hiddenMortgageExcludesPolicy:true,directPolicyWithoutClaimsRead:policyFile,discardedAfterNavigation:true,
    revokedAfterAuthorized200:true,reclassifiedAfterAuthorized200:true,listReclassifiedAfterAuthorized200:true,claimAccessLostAfterAuthorized200:true,clientBRemainedAvailable:true,browserWrites:0,externalCalls:0},null,2));
});
