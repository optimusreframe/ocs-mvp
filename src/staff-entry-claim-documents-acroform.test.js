import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createStaffClaimsWorkspace } from './staff-claims-workspace.js';
import { mountStaffEntryClaimDocuments } from './staff-entry-claim-documents.js';
import { createDocumentContentUploadJournal } from './staff-document-content-upload-journal.js';
import { sharedDocument, sharedText, waitShared } from './staff-shared-view-dom-fixture.js';

const agencyId='a1111111-1111-4111-8111-111111111111';
const claimId='b1111111-1111-4111-8111-111111111111';
const clientId='c1111111-1111-4111-8111-111111111111';
const draftId='d1111111-1111-4111-8111-111111111111';
const outputId='e1111111-1111-4111-8111-111111111111';
const uploadId='21111111-1111-4111-8111-111111111111';
const policy={claimScope:'assigned_or_created',clientScope:'assigned_or_created',taskScope:'agency_wide',documentAccess:'standard_only',noteAccess:'standard_only',mortgageVisibility:'hidden',clientContactVisibility:'hidden'};

function fixture(t,{seedUpload=false,deferDocuments=false}={}){
  const doc=sharedDocument('es'),create=doc.createElement.bind(doc);
  doc.createElement=tag=>{const node=create(tag);node.ownerDocument=doc;node.removeAttribute=key=>{delete node.attrs[key]};return node};
  const target=doc.createElement('div');doc.body.append(target);
  const auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId:'f1111111-1111-4111-8111-111111111111',role:'adjuster'}};
  const claim={id:claimId,clientId,version:4,policyholderIds:[]};
  const store=new Map(),storage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
  const calls={review:[],post:[],readDocument:[],download:[],writes:0,templateCatalog:0};
  let releaseDocuments,startedDocuments;
  const documentsStarted=new Promise(resolve=>{startedDocuments=resolve});
  const deferredDocuments=deferDocuments?new Promise(resolve=>{releaseDocuments=resolve}):null;
  let output={id:outputId,claimId,documentType:'generated_template',fileName:'synthetic-acroform.pdf',mediaType:'application/pdf',byteSize:1800,classification:'internal',scanStatus:'pending',status:'quarantined',visibility:'internal',version:1,visibilityRevision:1,createdAt:'2026-12-06T12:00:00.000Z',updatedAt:'2026-12-06T12:00:00.000Z',templateSource:{draftId,version:2,name:'Synthetic signed source form',claimVersion:4}};
  const uploadRow={id:uploadId,claimId,documentType:'other',fileName:'synthetic-upload.pdf',mediaType:'application/pdf',byteSize:null,classification:'internal',scanStatus:'not_uploaded',status:'metadata_only',visibility:'internal',version:1,visibilityRevision:1};
  const source={id:draftId,name:'Synthetic signed source form',documentType:'policy_declaration',content:'',fieldMappings:[{pdfField:'Policy Number',sourceField:'claim.number'}],status:'draft',version:2};
  const sdk={
    list:async()=>({items:[source],nextCursor:null}),read:async()=>source,
    renderReference:async()=>({renderMode:'acroform-text-v1',sourceBindingId:'11111111-2222-4222-8222-111111111111',sourceBindingSha256:'a'.repeat(64)}),
    reviewSourceClaimDocument:async input=>{calls.review.push(input);return{...input,sourceReviewSha256:'b'.repeat(64),rendererProfile:'acroform-text-v1',sourceVersion:1,sourceSha256:'c'.repeat(64),inventorySha256:'d'.repeat(64),mappedFields:[{pdfField:'Policy Number',sourceField:'claim.number',value:'SYNTHETIC-CLAIM-001'}],pages:1,byteSize:1800}},
    generateReviewedSourceClaimDocument:async input=>{calls.post.push(input);calls.writes++;return output},
    claimArtifactIntent:async()=>({state:'committed',documentId:outputId}),cancelClaimArtifactIntent:async()=>({state:'committed',documentId:outputId}),
  };
  const base=createStaffClaimsWorkspace({agencyId,async fetchImpl(path,options){
    const method=options.method??'GET';
    const json=(body,status=200)=>({status,ok:status>=200&&status<300,json:async()=>body});
    if(path==='/v1/agency/my-capabilities')return json({role:'adjuster',capabilities:['claims.read','documents.read','documents.write','documents.templates.manage'],accessPolicy:policy,accessPolicyVersion:1});
    if(path==='/v1/claims/'+claimId)return json({id:claimId,clientId,version:4,policyholderIds:[]});
    if(path==='/v1/claims/'+claimId+'/documents?limit=25'){
      startedDocuments();
      if(deferredDocuments)return deferredDocuments;
      return json({items:[output,uploadRow],nextCursor:null});
    }
    if(path==='/v1/claims/'+claimId+'/documents/'+outputId&&method==='GET')return json(output);
    assert.fail('Unexpected HTTP request: '+method+' '+path);
  }});
  const client=Object.assign(Object.create(Object.getPrototypeOf(base)),base,{
    documentTemplates:async()=>{calls.templateCatalog++;return sdk},
    readClaimDocument:async(_claim,id)=>{calls.readDocument.push(id);return structuredClone(output)},
    downloadClaimDocument:async(_claim,record)=>{calls.download.push(record.id);return new Blob(['%PDF synthetic artifact bytes'],{type:'application/pdf'})},
  });
  if(seedUpload)createDocumentContentUploadJournal({getContext:()=>auth,getStorage:()=>storage,claimId,documentId:uploadId,role:'adjuster',current:()=>true}).begin();
  const panel=mountStaffEntryClaimDocuments({target,client,claimId,clientId,role:'adjuster',current:()=>true,getContext:()=>auth,getStorage:()=>storage,t:(es)=>es,onSessionExpired(){assert.fail('session unexpectedly expired')}});
  t.after(()=>panel.dispose());
  const button=(label)=>target.querySelectorAll('button').find(node=>node.textContent===label);
  return{doc,target,panel,auth,claim,source,sdk,output,storage,store,calls,button,documentsStarted,
    releaseDocuments:()=>releaseDocuments?.({status:200,ok:true,json:async()=>({items:[output,uploadRow],nextCursor:null})}),
    text:()=>sharedText(target),setOutput:value=>{output=value}};
}

test('template actions stay unavailable until the authorized document page finishes loading',async t=>{
  const f=fixture(t,{deferDocuments:true});
  await f.documentsStarted;
  const choose=f.button('Elegir template');
  assert.ok(choose);
  assert.equal(choose.disabled,true,'the template panel is visible but unavailable while the claim document read is pending');
  choose.events.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.calls.templateCatalog,0,'a premature click cannot start a template catalog request');
  f.releaseDocuments();
  await waitShared(()=>f.button('Elegir template')&&!f.button('Elegir template').disabled);
  f.button('Elegir template').events.click();
  await waitShared(()=>f.calls.templateCatalog===1);
  assert.equal(f.text().includes('El Claim o el template cambió'),false,'unchanged context does not become a false conflict');
});

test('dedicated claim documents offers AcroForm review, one reviewed write, exact-document navigation and only a clean internal download',async t=>{
  const f=fixture(t);
  await waitShared(()=>f.button('Elegir template'));
  f.button('Elegir template').events.click();
  await waitShared(()=>f.button('Seleccionar template')||f.target.querySelectorAll('button').some(n=>n.textContent.includes('Synthetic signed source form')));
  const choose=f.target.querySelectorAll('button').find(n=>n.textContent.includes('Synthetic signed source form'));
  assert.ok(choose,'the AcroForm source template is selectable from dedicated claim Documents');
  choose.events.click();
  await waitShared(()=>f.button('Revisar generación'));
  f.button('Revisar generación').events.click();
  await waitShared(()=>f.button('Crear documento interno'));
  assert.match(f.text(),/SYNTHETIC-CLAIM-001/);
  assert.equal(f.calls.post.length,0,'review is read-only');
  f.button('Crear documento interno').events.click();
  await waitShared(()=>f.text().includes(outputId));
  assert.equal(f.calls.writes,1);
  assert.equal(f.calls.post[0].claimVersion,4);
  assert.match(f.text(),/Escaneo pendiente|Pendiente/);
  assert.equal(f.button('Descargar archivo'),undefined,'pending/quarantined output has no download action');
  const view=f.target.querySelectorAll('button').find(n=>n.textContent==='Ver documento');
  assert.ok(view,'the generated document can be opened by exact ID');
  view.events.click();
  await waitShared(()=>f.calls.readDocument.includes(outputId));
  assert.deepEqual(f.calls.readDocument,[outputId]);
  assert.equal(f.button('Descargar archivo'),undefined,'opening pending output reveals no bytes');
  f.setOutput({...f.output,status:'available_internal',scanStatus:'clean',byteSize:29});
  f.button('Ver documento').events.click();
  await waitShared(()=>f.button('Descargar archivo'));
  assert.match(f.text(),/Escaneo limpio|Limpio/);
});

test('the generation review and the existing attachment flow share a peer-operation barrier',async t=>{
  const f=fixture(t,{seedUpload:true});
  await waitShared(()=>f.button('Consultar acuse del envío'));
  assert.equal(f.button('Elegir template').disabled,true,'a retained attachment receipt keeps template actions unavailable');
  f.button('Elegir template').events.click();
  assert.equal(f.target.querySelectorAll('button').some(n=>n.textContent.includes('Synthetic signed source form')),false,
    'an unresolved attachment receipt prevents opening a generation candidate without a false conflict');
  assert.equal(f.calls.templateCatalog,0,'the blocked action does not start a template catalog request');
  assert.equal(f.calls.review.length,0);
  assert.equal(f.calls.writes,0);
});

test('an AcroForm review blocks starting a new attachment operation until it is backed out',async t=>{
  const f=fixture(t);
  await waitShared(()=>f.button('Subir archivo a cuarentena'));
  f.button('Elegir template').events.click();
  await waitShared(()=>f.target.querySelectorAll('button').some(n=>n.textContent.includes('Synthetic signed source form')));
  f.target.querySelectorAll('button').find(n=>n.textContent.includes('Synthetic signed source form')).events.click();
  await waitShared(()=>f.button('Revisar generación'));
  f.button('Revisar generación').events.click();
  await waitShared(()=>f.button('Crear documento interno'));
  f.button('Subir archivo a cuarentena').events.click();
  assert.equal(f.target.querySelectorAll('input').length,0,'the attachment UI does not open during template review');
});
