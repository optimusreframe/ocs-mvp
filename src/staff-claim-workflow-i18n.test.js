import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';
import{translateStaffClaimWorkflowText as tr}from'./staff-claim-workflow-i18n.js';
import{applyPortalPreviewLanguage,loadPortalPreviewTranslations}from'./portal-preview-i18n.js';
import{renderStaffClaimWorkflow}from'./staff-auth-gate-view.js';
await Promise.all([loadPortalPreviewTranslations('es'),loadPortalPreviewTranslations('en')]);
const pairs=[['Etapa actual: Inicio · open','Current stage: Inicio · open'],['Continuar a Inicio','Continue to Inicio'],['Cambiar etapa a Inicio','Change stage to Inicio'],['Faltan documentos limpios: estimate, Inicio','Missing clean documents: estimate, Inicio'],['Etapa Inicio bloqueada: estimate, Inicio','Stage Inicio blocked: estimate, Inicio'],['Inicio: faltan estimate, Inicio.','Inicio: missing estimate, Inicio.'],['La API local respondió con estado 403.','The local API returned status 403.'],['Faltan documentos limpios: requisitos del flujo','Missing clean documents: workflow requirements'],['Inicio: faltan requisitos del flujo.','Inicio: missing workflow requirements.'],['La API local respondió con estado desconocido.','The local API returned status unknown.'],['Etapa Inicio bloqueada: ','Stage Inicio blocked: ']];
for(const[es,en]of pairs)test(`workflow dynamic copy roundtrips while preserving data: ${es}`,()=>{assert.equal(tr(es,'en'),en);assert.equal(tr(en,'es'),es);assert.equal(tr(es,'es'),es);assert.equal(tr(en,'en-US'),en)});
test('unknown strings, public names and wire identifiers are not translated by the contextual translator',()=>{for(const v of ['Inicio','Assistant <Synthetic>','estimate','review','Synthetic server detail'])assert.equal(tr(v,'en'),null);assert.equal(tr(null,'en'),null)});
test('all current assignment and transition projection notices have reversible translations',()=>{
 const paths=['./staff-claim-assignment.js','./staff-transition-projection-refresh.js'];const notices=new Set();
 for(const p of paths){const source=readFileSync(new URL(p,import.meta.url),'utf8');for(const match of source.matchAll(/(?:staffAssignmentError|staffAssignmentMessage|staffWorkflowError)\s*=\s*'([^']+)'/g))if(match[1])notices.add(match[1]);}
 // Portfolio messages belong to the portfolio, not this scope. Both projection outcomes appear in this panel.
 for(const value of ['Responsable actualizado en el claim.','Etapa actualizada en el expediente.','La asignación se confirmó, pero el flujo necesita una nueva lectura.','La etapa se confirmó, pero el flujo necesita una nueva lectura.','La etapa se confirmó, pero no se pudo actualizar toda la vista. Actualiza la lectura; no repitas la transición.'])notices.add(value);
 assert.ok(notices.size>=10);for(const es of notices){const en=tr(es,'en');assert.ok(en,es);assert.notEqual(en,es);assert.equal(tr(en,'es'),es)}
});
class Element{
 constructor(tag,doc){this.tagName=tag;this.nodeType=1;this.ownerDocument=doc;this.children=[];this.dataset={};this.attrs={};this.listeners={};this.className='';}
 append(...nodes){for(const n of nodes){n.parentElement=this;this.children.push(n)}}
 set textContent(v){this.children=[];if(v!=='')this.append({nodeType:3,nodeValue:String(v),parentElement:this})}get textContent(){return this.children.map(n=>n.nodeType===3?n.nodeValue:n.textContent).join('')}
 setAttribute(k,v){this.attrs[k]=v}getAttribute(k){return this.attrs[k]??(k==='title'?this.title??null:null)}addEventListener(k,v){this.listeners[k]=v}
 closest(s){if(/^\.[\w-]+$/.test(s)&&this.className.split(' ').includes(s.slice(1))||s==='[data-portal-translate="off"]'&&this.getAttribute('data-portal-translate')==='off')return this;return this.parentElement?.closest(s)??null}
 querySelectorAll(s){return this.children.filter(n=>n.nodeType===1).flatMap(n=>[n,...n.querySelectorAll('*')]).filter(n=>s==='*'||s==='[data-staff-claim-assignee-label]'&&n.getAttribute('data-staff-claim-assignee-label')!==null)}
 get childElementCount(){return this.children.filter(n=>n.nodeType===1).length}
}
function fixture(extra={}){
 const doc={documentElement:{lang:'es'},createElement:tag=>new Element(tag,doc),createTreeWalker(root){const nodes=[];const visit=n=>{if(n.nodeType===3)nodes.push(n);else n.children.forEach(visit)};visit(root);let i=0;return{nextNode:()=>nodes[i++]??null}}},old=globalThis.document;
 const members=[{membershipId:'71111111-1111-4111-8111-111111111111',role:'adjuster',displayLabel:'Assistant <Synthetic>'},{membershipId:'71111111-1111-4111-8111-111111111114',role:'adjuster',displayLabel:'Assistant <Synthetic>'},{membershipId:'71111111-1111-4111-8111-111111111115',role:'assistant',displayLabel:null}];let assigned,transitioned,read=0;
 const ctx={staffAuthSession:{snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId:'synthetic-agency',membershipId:'synthetic-member',role:'adjuster'}}},staffCapabilitiesVerified:true,staffCanReadWorkflow:true,staffClaimsCanWrite:true,staffCanAssign:true,staffClaimsDetail:{id:'synthetic-claim',clientId:'synthetic-client',version:3},staffClaimsGeneration:1,staffWorkflowState:{version:3,stage:'Inicio',status:'open',transitions:[{key:'immutable-ready-key',to:'review',ready:true,missingDocumentTypes:[]},{key:'immutable-blocked-key',to:'Inicio',ready:false,missingDocumentTypes:['estimate','Inicio']}]},staffAssignees:members,staffCurrentAssigneeId:members[1].membershipId,assignStaffClaim:id=>assigned=id,transitionStaffClaim:key=>transitioned=key,loadStaffClaimDetail:()=>read++,...extra};
 globalThis.document=doc;try{return{doc,ctx,root:renderStaffClaimWorkflow(ctx),members,get assigned(){return assigned},get transitioned(){return transitioned},get read(){return read}}}finally{if(old===undefined)delete globalThis.document;else globalThis.document=old}
}
const nodes=root=>[root,...root.querySelectorAll('*')],controls=root=>nodes(root).filter(n=>['select','button','option'].includes(n.tagName));
const snapshot=root=>controls(root).map(n=>({node:n,value:n.value,selected:n.selected,disabled:n.disabled,listener:n.listeners}));
test('actual workflow renderer translates visible and accessible copy, roundtrips roles, and preserves selection, handlers and wire values',()=>{
 const h=fixture(),before=snapshot(h.root),select=controls(h.root).find(n=>n.tagName==='select');select.value=h.members[1].membershipId;
 applyPortalPreviewLanguage(h.root,'en');assert.ok(h.root.textContent.includes('Claim workflow'));assert.ok(h.root.textContent.includes('Current stage: Inicio · open'));assert.ok(h.root.textContent.includes('Inicio: missing estimate, Inicio.'));assert.equal(nodes(h.root).find(n=>n.textContent==='Continue to Inicio').getAttribute('aria-label'),'Stage Inicio blocked: estimate, Inicio');assert.equal(nodes(h.root).find(n=>n.textContent==='Continue to Inicio').getAttribute('title'),'Missing clean documents: estimate, Inicio');
 let options=select.children.filter(n=>n.value);assert.ok(options[0].textContent.includes('Assistant <Synthetic> · Adjuster'));assert.ok(options[0].textContent.includes(h.members[0].membershipId));assert.ok(options[2].textContent.startsWith('Unlabeled member · Assistant'));assert.equal(select.getAttribute('aria-label'),'Claim assignee');
 const after=snapshot(h.root);assert.deepEqual(after.map(({value,...v})=>v),before.map(({value,...v})=>v));assert.equal(select.value,h.members[1].membershipId);
 applyPortalPreviewLanguage(h.root,'es');assert.ok(h.root.textContent.includes('Flujo del claim'));assert.ok(options[0].textContent.includes('Assistant <Synthetic> · Ajustador'));assert.ok(options[2].textContent.startsWith('Miembro sin etiqueta · Asistente'));assert.equal(select.getAttribute('aria-label'),'Responsable del claim');assert.equal(select.value,h.members[1].membershipId);
 applyPortalPreviewLanguage(h.root,'en');const firstText=h.root.textContent;applyPortalPreviewLanguage(h.root,'en');assert.equal(h.root.textContent,firstText);
 const form=nodes(h.root).find(n=>n.className==='ocs-staff-claim-assignment');form.listeners.submit({preventDefault(){}});assert.equal(h.assigned,h.members[1].membershipId);nodes(h.root).find(n=>n.textContent==='Continue to review').listeners.click();assert.equal(h.transitioned,'immutable-ready-key');
});
for(const[title,extra,english]of[
 ['denied',{staffCanReadWorkflow:false,staffCanAssign:false},'The workflow is hidden'],
 ['loading',{staffWorkflowLoading:true},'Loading workflow…'],
 ['mismatch',{staffWorkflowState:{version:2}},'different versions'],
 ['empty',{staffWorkflowState:{version:3,stage:'review',status:'open',transitions:[]}},'There are no transitions'],
 ['read only',{staffClaimsCanWrite:false},'cannot advance the stage'],
 ['assignment retry',{staffClaimMutationRetry:{kind:'assign',claimId:'synthetic-claim',claimVersion:3,generation:1,assigneeMembershipId:'synthetic-member'}},'Retry assignment'],
 ['stage retry',{staffClaimMutationRetry:{kind:'transition',claimId:'synthetic-claim',claimVersion:3,generation:1,transitionKey:'synthetic-transition'}},'Retry stage change'],
 ['busy',{staffWorkflowMutation:true,staffAssignmentMessage:'Guardando responsable…'},'Saving assignee…'],
 ['partial confirmed',{staffAssignmentMessage:'La asignación se confirmó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas la asignación.'},'do not repeat the assignment'],
 ['read blocked',{staffAssignmentReadBlocked:true,staffAssignmentError:'La lista de responsables no pasó la validación del cliente.'},'Reread case file'],
 ['permission changed',{staffWorkflowReadDenied:true,staffWorkflowError:'El permiso del flujo cambió; vuelve a abrir el expediente.'},'Workflow permission changed']
])test(`actual workflow ${title} state localizes while action guards stay identical`,()=>{
 const h=fixture(extra),before=snapshot(h.root);applyPortalPreviewLanguage(h.root,'en');assert.ok(h.root.textContent.includes(english),h.root.textContent);assert.deepEqual(snapshot(h.root),before);applyPortalPreviewLanguage(h.root,'es');assert.deepEqual(snapshot(h.root),before);
});
test('unknown workflow error is preserved literally and contextual translations never affect a sibling',()=>{
 const h=fixture({staffAssignmentError:'Inicio'}),outside=h.doc.createElement('div'),label=h.doc.createElement('span');label.textContent='Flujo del claim';outside.append(label);applyPortalPreviewLanguage(h.root,'en');assert.ok(nodes(h.root).some(n=>n.textContent==='Inicio'));assert.equal(label.textContent,'Flujo del claim');
});

// Exercise the real SDK error constructors rather than assuming a generic API message.
const {createStaffClaimsWorkspace}=await import('./staff-claims-workspace.js');
for(const method of ['readWorkflow','assign','transition'])for(const status of (method==='readWorkflow'?[401,403,404,503]:[401,403,404,412,422,503]))test(`real SDK ${method} HTTP ${status} error has an English projection and reversible Spanish`,async()=>{
 const agencyId='11111111-1111-4111-8111-111111111111',claimId='61111111-1111-4111-8111-111111111111',member='71111111-1111-4111-8111-111111111111';
 const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>({ok:false,status,json:async()=>({error:'Synthetic server text must not be projected'})})});
 const call=()=>method==='readWorkflow'?client.readWorkflow(claimId):method==='assign'?client.assign(claimId,1,member,'synthetic-key-00001'):client.transition(claimId,1,'review','synthetic-key-00001');
 let failure;try{await call()}catch(error){failure=error}assert.equal(failure.status,status);const en=tr(failure.message,'en');assert.ok(en,failure.message);assert.notEqual(en,failure.message);assert.equal(tr(en,'es'),failure.message);assert.ok(!en.includes('Synthetic server text'));
});

test('Current out-of-page Claim assignee reference translates interface copy while retaining its exact identity',()=>{
 const id='e0260000-1111-4111-8111-000000000060';assert.equal(tr('Responsable actual fuera de esta página · '+id,'en'),'Current assignee outside this page · '+id);assert.equal(tr('Current assignee outside this page · '+id,'es'),'Responsable actual fuera de esta página · '+id);
});
