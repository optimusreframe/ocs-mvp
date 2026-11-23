import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createStaffAgencyClosureAssessment } from './staff-agency-closure-assessment.js';
import { loadPortalPreviewTranslations, translatePortalPreviewText } from './portal-preview-i18n.js';

await Promise.all([loadPortalPreviewTranslations('es'), loadPortalPreviewTranslations('en')]);

const root=new URL('../',import.meta.url);
const read=(path)=>readFileSync(new URL(path,root),'utf8');

test('closure assessment screen is read-only, grouped, retryable and Admin-only in the authenticated shell',()=>{
  const screen=read('src/staff-agency-closure-assessment.js');
  const shell=read('src/staff-auth-gate-view.js');
  assert.match(screen,/client\.readAgencyClosureAssessment\(\)/);
  assert.match(screen,/closureAllowed:false|Cierre no disponible/);
  assert.match(screen,/Reintentar evaluación/);
  assert.match(screen,/Operación y acceso[\s\S]*Trabajo pendiente[\s\S]*Evidencia y lineage/);
  assert.match(screen,/REVIEW_LABELS/);
  assert.doesNotMatch(screen,/fetch\(|requestMutation|POST|PATCH|DELETE/i,'the screen has no mutation path');
  assert.match(shell,/auth\.selectedAgency\.role==='agency_admin'\)button\('Evaluación de dependencias de cierre'/);
  assert.match(shell,/staffClaimsView==='closure-assessment'[\s\S]*?createStaffAgencyClosureAssessment/);
  assert.match(shell,/context\.staffAuthGate\._agencyClosureAssessment\.mount\(mount\)/);
});

class FakeElement {
  constructor(tagName){this.tagName=tagName;this.children=[];this.attributes={};this.handlers={};this.dataset={};this._text='';this.disabled=false;}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=[...nodes];}
  setAttribute(name,value){this.attributes[name]=String(value);}
  addEventListener(name,handler){this.handlers[name]=handler;}
  get textContent(){return this._text+this.children.map((child)=>child.textContent??'').join('');}
  set textContent(value){this._text=String(value);this.children=[];}
}

async function withFakeDocument(fn){
  const previous=globalThis.document;
  globalThis.document={createElement:(tagName)=>new FakeElement(tagName)};
  try{return await fn();}finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
}

function syntheticAssessment(){
  return {agencyId:'11111111-1111-4111-8111-111111111111',assessedAt:'2026-11-02T12:00:00.000Z',closureAllowed:false,transitionAvailable:false,externalServices:false,
    counts:{activeMemberships:1,suspendedMemberships:0,activeClients:2,openClaims:3,activeTasks:4,documents:5,pendingApprovals:6,activeRetentionHolds:7,activePolicyJobs:8,activeExportJobs:9,openPortalRequests:10,openMitigationRequests:11,pendingImports:12,openFinanceAnnotations:13,openSupportAccessGrants:14,auditEvents:15,membershipHistory:16,relationshipHistory:17,configurationHistory:18},
    manualReviewRequired:['identity_bindings','encrypted_delivery_outbox','external_service_accounts']};
}

test('closure assessment renders loading and all 19 aggregate counts, and retry recovers from an error',async()=>{
  await withFakeDocument(async()=>{
    let release;
    const pending=new Promise((resolve)=>{release=resolve;});
    const firstContainer=new FakeElement('div');
    const loadingScreen=createStaffAgencyClosureAssessment({client:{readAgencyClosureAssessment:()=>pending}});
    loadingScreen.mount(firstContainer);
    assert.equal(firstContainer.children[0].children.some((node)=>node.attributes.role==='status'),true);
    release(syntheticAssessment());
    await new Promise((resolve)=>setImmediate(resolve));
    const successRoot=firstContainer.children[0];
    assert.match(successRoot.textContent,/Evaluación de solo lectura/);
    assert.match(successRoot.textContent,/Revisión manual requerida/);
    const metricItems=successRoot.children.filter((node)=>node.tagName==='section').slice(0,3).flatMap((group)=>group.children.find((node)=>node.tagName==='dl').children);
    assert.equal(metricItems.length,19,'all aggregate metrics render');
    const renderedMetrics=Object.fromEntries(metricItems.map((item)=>[item.children[0].textContent,item.children[1].textContent]));
    for(const [label,count] of Object.entries({
      'Miembros activos':1,'Miembros suspendidos':0,'Clientes activos':2,'Claims en curso':3,'Tareas abiertas':4,'Documentos':5,
      'Aprobaciones pendientes':6,'Legal holds activos':7,'Extracciones de póliza activas':8,'Exports en proceso':9,'Solicitudes pendientes del portal':10,
      'Solicitudes Mitigation':11,'Importaciones por revisar':12,'Anotaciones financieras':13,'Solicitudes de acceso de soporte':14,
      'Eventos de auditoría':15,'Historial de memberships':16,'Historial de relaciones':17,'Historial de configuración':18,
    }))assert.equal(renderedMetrics[label],String(count),`renders ${label} with its matching aggregate`);
    assert.equal(Object.keys(renderedMetrics).length,19);
    assert.equal(successRoot.children.filter((node)=>node.tagName==='section').length,4,'three metric groups and the manual-review group render');
    assert.equal(successRoot.children.flatMap((node)=>node.children).some((node)=>node.tagName==='button'),false,'successful read-only view has no action button');

    let attempts=0;
    const errorContainer=new FakeElement('div');
    const retryScreen=createStaffAgencyClosureAssessment({client:{async readAgencyClosureAssessment(){attempts++;if(attempts===1)throw new Error('temporary local read failure');return syntheticAssessment();}}});
    retryScreen.mount(errorContainer);
    await new Promise((resolve)=>setImmediate(resolve));
    const errorRoot=errorContainer.children[0];
    assert.equal(errorRoot.children.some((node)=>node.attributes.role==='alert'),true);
    assert.equal(errorRoot.textContent.includes('temporary local read failure'),false,'internal transport errors are not reflected into the user-facing view');
    assert.match(errorRoot.textContent,/No se pudo cargar la evaluación/);
    const retry=errorRoot.children.find((node)=>node.tagName==='button');
    assert.equal(retry.textContent,'Reintentar evaluación');
    retry.handlers.click();
    await new Promise((resolve)=>setImmediate(resolve));
    assert.equal(attempts,2);
    assert.match(errorContainer.children[0].textContent,/Cierre no disponible/);
  });
});

test('a slower stale closure assessment response cannot replace a newer refresh result',async()=>{
  await withFakeDocument(async()=>{
    let releaseFirst;
    let attempts=0;
    const first=new Promise((resolve)=>{releaseFirst=resolve;});
    const newer={...syntheticAssessment(),counts:{...syntheticAssessment().counts,openClaims:42}};
    const container=new FakeElement('div');
    const screen=createStaffAgencyClosureAssessment({client:{readAgencyClosureAssessment(){attempts++;return attempts===1?first:Promise.resolve(newer);}}});
    screen.mount(container);
    const refresh=screen.refresh();
    await refresh;
    assert.equal(screen.snapshot().assessment.counts.openClaims,42);
    releaseFirst(syntheticAssessment());
    await new Promise((resolve)=>setImmediate(resolve));
    assert.equal(screen.snapshot().assessment.counts.openClaims,42,'the obsolete response does not overwrite the newer assessment');
    assert.equal(container.children[0].textContent.includes('42'),true);
  });
});

test('closure assessment labels and states have explicit Spanish and English translations',()=>{
  const translations=[
    ['Evaluación de solo lectura. No cierra la agencia, no elimina datos y no contacta servicios externos.','Read-only assessment. It does not close the agency, delete data, or contact external services.'],
    ['Cargando dependencias de esta agencia…','Loading agency dependencies…'],
    ['No se pudo cargar la evaluación.','Could not load the assessment.'],
    ['Reintentar evaluación','Retry assessment'],
    ['No hay una evaluación cargada.','No assessment is loaded.'],
    ['Cierre no disponible','Closure unavailable'],
    ['Esta evaluación no autoriza ningún cambio de estado.','This assessment does not authorize a status change.'],
    ['Operación y acceso','Operations & access'],['Trabajo pendiente','Outstanding work'],['Evidencia y lineage','Evidence & lineage'],
    ['Miembros activos','Active members'],['Miembros suspendidos','Suspended members'],['Clientes activos','Active clients'],['Claims en curso','Open claims'],
    ['Tareas abiertas','Open tasks'],['Documentos','Documents'],['Aprobaciones pendientes','Pending approvals'],['Legal holds activos','Active legal holds'],
    ['Extracciones de póliza activas','Active policy extractions'],['Exports en proceso','Exports in progress'],['Solicitudes pendientes del portal','Open portal requests'],
    ['Solicitudes Mitigation','Mitigation requests'],['Importaciones por revisar','Imports to review'],['Anotaciones financieras','Finance annotations'],
    ['Solicitudes de acceso de soporte','Support grant requests'],['Eventos de auditoría','Audit events'],['Historial de memberships','Membership history'],
    ['Historial de relaciones','Relationship history'],['Historial de configuración','Configuration history'],['Revisión manual requerida','Manual review required'],
    ['Vínculos de identidad','Identity bindings'],['Outbox de entregas cifradas','Encrypted delivery outbox'],['Cuentas de servicios externos','External service accounts'],
  ];
  for(const [spanish,english] of translations){assert.equal(translatePortalPreviewText(spanish,'en'),english,`Spanish → English: ${spanish}`);assert.equal(translatePortalPreviewText(english,'es'),spanish,`English → Spanish: ${english}`);}
});

test('only a current 401 invokes staff-session revalidation',async()=>{
  await withFakeDocument(async()=>{
    let refreshAuthCount=0;
    const currentContainer=new FakeElement('div');
    const unauthorized=Object.assign(new Error('private gateway detail'),{status:401});
    const currentScreen=createStaffAgencyClosureAssessment({client:{async readAgencyClosureAssessment(){throw unauthorized;}},onAuthError:async()=>{refreshAuthCount++;}});
    currentScreen.mount(currentContainer);
    await new Promise((resolve)=>setImmediate(resolve));
    assert.equal(refreshAuthCount,1);
    assert.equal(currentContainer.children[0].children.some((node)=>node.attributes.role==='alert'),true);
    assert.equal(currentContainer.children[0].textContent.includes('private gateway detail'),false);

    let releaseFirst;
    let attempts=0;
    const first=new Promise((resolve,reject)=>{releaseFirst={resolve,reject};});
    const staleContainer=new FakeElement('div');
    const staleScreen=createStaffAgencyClosureAssessment({client:{readAgencyClosureAssessment(){attempts++;return attempts===1?first:Promise.resolve(syntheticAssessment());}},onAuthError:async()=>{refreshAuthCount++;}});
    staleScreen.mount(staleContainer);
    await staleScreen.refresh();
    releaseFirst.reject(unauthorized);
    await new Promise((resolve)=>setImmediate(resolve));
    assert.equal(refreshAuthCount,1,'a superseded 401 does not revalidate or log out the current session');
    assert.equal(staleScreen.snapshot().assessment.counts.openClaims,3);
  });
});
