import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderStaffAuthGateView, renderStaffClaimWorkflow, openStaffHome, openStaffMitigationDirectory } from './staff-auth-gate-view.js';
import {captureCalendarMutationFocus,hasActiveCalendarReplacementFocus}from'./calendar-mutation-focus.js';

class NodeMock {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = {}; this.style = {}; this.className = ''; this.textContent = ''; this.id = ''; this.removed = false; }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  focus() { this.focused = true; }
  remove() { this.removed = true; if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null; }
  getAttribute(name) { return this.attributes[name]??null; }
  removeAttribute(name) { delete this.attributes[name]; }
  insertBefore(node,before) {node.parent=this;const i=this.children.indexOf(before);if(i<0)this.children.push(node);else this.children.splice(i,0,node);}
  querySelectorAll(selector) {const all=this.children.flatMap(n=>[n,...(n.querySelectorAll?.('*')||[])]);if(selector==='*')return all;const m=selector.match(/^\[([^=\]]+)\]$/);return m?all.filter(n=>n.getAttribute?.(m[1])!==null&&n.getAttribute?.(m[1])!==undefined):[];}
  contains(node) { return this===node||this.children.some(child=>child.contains?.(node)); }
  get childElementCount() { return this.children.length; }
  querySelector(selector) {
    if (selector === '.ocs-staff-auth-card') return this.children.find(node => node.className === 'ocs-staff-auth-card') || null;
    if (selector === '.ocs-staff-auth-mark') return this.children.find(node => node.className === 'ocs-staff-auth-mark') || null;
    if (selector === 'h1') return this.children.find(node => node.tagName === 'h1') || null;
    if (selector === '#ocs-staff-auth-description') return this.children.find(node => node.id === 'ocs-staff-auth-description') || null;
    if (selector === '[data-auth-body]') return this.children.find(node => node.dataset.authBody === '') || null;
    if (selector === 'button:not([disabled]),select') return this.children.find(node => ['button', 'select'].includes(node.tagName)) || null;
    return null;
  }
}

function installDocumentMock(t) {
  const ids = new Map();
  const doc = {
    head: { append(node) { if (node.id) ids.set(node.id, node); } },
    body: { children: [], append(node) { this.children.push(node); } },
    getElementById(id) { return ids.get(id) || null; },
    createElement(tag) { return new NodeMock(tag); },
  };
  const previous = globalThis.document;
  globalThis.document = doc;
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  return doc;
}

function createContext(mode) {
  const calls = { cleared: 0, inert: [], login: 0 };
  return {
    calls,
    context: {
      staffAuthGate: null,
      staffAuthSession: { snapshot: { mode, agencies: [], selectedAgency: null }, startLogin() { calls.login++; }, changeAgency() { calls.agencyChanged = true; this.snapshot.mode = 'agency-selection-required'; return true; } },
      staffClaimsView: 'home',
      staffClaimsError: '',
      staffClientDirectory: null,
      staffTaskInbox: null,
      staffDocumentLibrary: null,
      staffAgencyBrandingAdmin: null,
      staffCustomFieldsAdmin: null,
      staffRoleCapabilitiesAdmin: null,
      staffAccessPoliciesAdmin: null,
      staffClaimsClientForSession: async () => ({ agencyId: 'agency-a' }),
      clearStaffClaimsWorkspace() { calls.cleared++; },
      setStaffAuthGateInert(value) { calls.inert.push(value); },
      renderStaffAuthGate() { calls.rendered = (calls.rendered || 0) + 1; },
    },
  };
}

test('pending staff session displays a blocking status without exposing demo content', t => {
  installDocumentMock(t);
  const { context, calls } = createContext('pending');
  renderStaffAuthGateView(context);
  const gate = context.staffAuthGate;
  const card = gate.querySelector('.ocs-staff-auth-card');
  assert.equal(card.querySelector('h1').textContent, 'Verificando sesión');
  const body = card.children.find(node => node.dataset.authBody === '');
  assert.match(body.children[0].textContent, /permanecerá oculto/);
  assert.deepEqual(calls.inert, [true]);
  assert.equal(calls.login, 0);
});

test('login-required gate exposes only the explicit login action and routes it through the session client', async t => {
  installDocumentMock(t);
  const { context, calls } = createContext('login-required');
  renderStaffAuthGateView(context);
  const card = context.staffAuthGate.querySelector('.ocs-staff-auth-card');
  const body = card.children.find(node => node.dataset.authBody === '');
  const login = body.children.flatMap(node => node.children || []).find(node => node.textContent === 'Iniciar sesión segura');
  assert.ok(login);
  await login.listeners.click();
  assert.equal(calls.login, 1);
  assert.deepEqual(calls.inert, [true]);
});

test('authentication gate branding uses stylesheet policy instead of inline style attributes', t => {
  installDocumentMock(t);
  const { context } = createContext('workspace-unavailable');
  context.staffAuthSession.snapshot.selectedAgency = { agencyId: 'agency-demo', displayName: 'Agencia demo', roleLabel: 'Admin' };
  context.staffAuthSession.snapshot.agencies = [];
  context.staffAuthSession.snapshot.agencyProfile = { companyProfile: { brandColor: 'red' } };
  context.staffAgencyProfileRequest = 'agency-demo';
  renderStaffAuthGateView(context);
  const card = context.staffAuthGate.querySelector('.ocs-staff-auth-card');
  const mark = card.querySelector('.ocs-staff-auth-mark');
  assert.equal(mark.style.backgroundColor, undefined);
});

test('changing the active agency clears the previous staff workspace before rendering the selector', async t => {
  installDocumentMock(t);
  const { context, calls } = createContext('workspace-unavailable');
  context.staffAuthSession.snapshot.agencies = [
    { agencyId: 'agency-a', displayName: 'Agencia A', roleLabel: 'Admin' },
    { agencyId: 'agency-b', displayName: 'Agencia B', roleLabel: 'Ajustador' },
  ];
  context.staffAuthSession.snapshot.selectedAgency = context.staffAuthSession.snapshot.agencies[0];
  context.staffAuthSession.snapshot.agencyProfile = { companyProfile: { legalName: 'Agencia A' } };
  renderStaffAuthGateView(context);
  const body = context.staffAuthGate.querySelector('.ocs-staff-auth-card').querySelector('[data-auth-body]');
  const changeAgency = body.children.flatMap(node => node.children || []).find(node => node.textContent === 'Cambiar agencia');
  assert.ok(changeAgency);
  await changeAgency.listeners.click();
  assert.equal(calls.agencyChanged, true);
  assert.equal(calls.cleared, 1, 'all view generations and cached agency projections are invalidated');
  assert.equal(calls.rendered, 1);
});

test('a pending staff module open cannot restore the previous agency workspace after switching away', async t => {
  installDocumentMock(t);
  const { context } = createContext('workspace-unavailable');
  context.staffAuthSession.snapshot.agencies = [
    { agencyId: 'agency-a', displayName: 'Agencia A', roleLabel: 'Admin' },
    { agencyId: 'agency-b', displayName: 'Agencia B', roleLabel: 'Ajustador' },
  ];
  context.staffAuthSession.snapshot.selectedAgency = context.staffAuthSession.snapshot.agencies[0];
  context.staffAuthSession.snapshot.agencyProfile = { companyProfile: { legalName: 'Agencia A' } };
  renderStaffAuthGateView(context);
  const body = context.staffAuthGate.querySelector('.ocs-staff-auth-card').querySelector('[data-auth-body]');
  const openApprovals = body.children.flatMap(node => node.children || []).find(node => node.textContent === 'Cola de propuestas');
  assert.ok(openApprovals);
  openApprovals.listeners.click();
  context.staffAuthSession.snapshot.mode = 'agency-selection-required';
  context.staffAuthSession.snapshot.selectedAgency = null;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(context.staffClaimsView, 'home');
  assert.equal(context.staffAuthGate._welcomeApprovals, undefined);
});

test('deferred Staff module opens ignore agency changes across every admin entry point', async t => {
  installDocumentMock(t);
  const labels = ['Cartera de clientes', 'Bandeja de tareas', 'Biblioteca de documentos', 'Branding y perfil', 'Evaluación de dependencias de cierre', 'Campos personalizados', 'Roles y permisos', 'Alcance y visibilidad'];
  for (const label of labels) {
    const { context } = createContext('workspace-unavailable');
    context.staffAuthSession.snapshot.agencies = [
      { agencyId: 'agency-a', displayName: 'Agencia A', roleLabel: 'Admin', role: 'agency_admin' },
      { agencyId: 'agency-b', displayName: 'Agencia B', roleLabel: 'Admin', role: 'agency_admin' },
    ];
    context.staffAuthSession.snapshot.selectedAgency = context.staffAuthSession.snapshot.agencies[0];
    context.staffAuthSession.snapshot.agencyProfile = { companyProfile: { legalName: 'Agencia A' } };
    renderStaffAuthGateView(context);
    const body = context.staffAuthGate.querySelector('.ocs-staff-auth-card').querySelector('[data-auth-body]');
    const action = body.children.flatMap(node => node.children || []).find(node => node.textContent === label);
    assert.ok(action, `entry point exists: ${label}`);
    const pending = action.listeners.click();
    context.staffAuthSession.snapshot.mode = 'agency-selection-required';
    context.staffAuthSession.snapshot.selectedAgency = null;
    await pending;
    assert.equal(context.staffClaimsView, 'home', `${label} cannot replace the view after agency change`);
    assert.equal(context.staffClientDirectory, null, `${label} cannot populate a prior-agency module cache`);
    assert.equal(context.staffClaimsError, '', `${label} cannot write an old-agency error into the new session`);
  }
});

test('claim relationship history shows policy before and after IDs and explains guarded restore', () => {
  const source=readFileSync(new URL('./staff-relationship-history-reader.js',import.meta.url),'utf8');
  assert.match(source,/claim_policy:'Póliza del claim'/);
  assert.match(source,/event\.previousPolicyId\?\?'ninguna'.*event\.nextPolicyId\?\?'ninguna'/);
  assert.match(source,/Se restaurará el vínculo anterior de póliza/);
  assert.match(source,/que la póliza anterior siga activa para la misma propiedad/);
});

test('invalidated portfolio displays its read error and retry without cached rows, false empty or obsolete pagination',t=>{
 installDocumentMock(t);const{context}=createContext('workspace-unavailable');context.staffAuthSession.snapshot.selectedAgency={agencyId:'agency-a',displayName:'Synthetic agency',membershipId:'synthetic-member',role:'agency_admin',roleLabel:'Admin'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest='agency-a';
 Object.assign(context,{staffClaimsView:'list',staffClaimCreate:{open:false},staffClaimsPage:{items:[{id:'synthetic-old',clientName:'STALE PRIVATE ROW'}],nextCursor:'obsolete',error:'Synthetic portfolio read500'},staffClaimsCursors:[null],staffClaimsQuery:'',staffClaimsStatus:'',staffClaimsSort:'updated_desc',staffClaimsLoading:false});
 const calls=[];context.loadStaffClaimsPage=cursor=>calls.push(cursor);renderStaffAuthGateView(context);
 const walk=node=>[node,...node.children.flatMap(walk)],nodes=walk(context.staffAuthGate),text=nodes.map(n=>n.textContent).join(' ');
 assert.match(text,/No se pudo leer la cartera/);assert.doesNotMatch(text,/STALE PRIVATE ROW|No hay claims|Siguiente/);const retry=nodes.find(n=>n.tagName==='button'&&n.textContent==='Reintentar');assert.ok(retry);retry.listeners.click();assert.deepEqual(calls,[null]);
 const back=nodes.find(n=>n.tagName==='button'&&n.textContent==='Volver');assert.ok(back);back.listeners.click();assert.equal(context.staffClaimsView,'home');assert.equal(context.staffClaimsError,'');
 context.staffClaimsView='list';context.staffCapabilitiesVerified=true;context.staffClaimsPage={items:[{id:'61111111-1111-4111-8111-111111111111',clientId:'21111111-1111-4111-8111-111111111111',clientName:'Synthetic refreshed',lossType:'water',lossDate:'2026-01-15',region:'FL',stage:'review',status:'open'}],nextCursor:null};renderStaffAuthGateView(context);assert.match(walk(context.staffAuthGate).map(n=>n.textContent).join(' '),/Synthetic refreshed/);assert.doesNotMatch(walk(context.staffAuthGate).map(n=>n.textContent).join(' '),/Synthetic portfolio read500/);
});

test('Core hydration frame from a previous identity hides cached private summary and document panel',t=>{
 installDocumentMock(t);const{context}=createContext('workspace-unavailable');context.staffAuthSession.snapshot.selectedAgency={agencyId:'agency-a',displayName:'Synthetic agency',roleLabel:'Admin'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest='agency-a';
 Object.assign(context,{staffClaimsView:'detail',staffClaimsLoading:false,staffClaimsError:'',staffClaimsRequestedClaimId:'61111111-1111-4111-8111-111111111111',staffClaimsSelectedClientId:'21111111-1111-4111-8111-111111111111',staffClaimDetailReadIdentity:{current:()=>false},staffClaimsDetail:{id:'61111111-1111-4111-8111-111111111111',clientId:'21111111-1111-4111-8111-111111111111',clientName:'SYNTHETIC PRIVATE CORE SUMMARY'},staffClaimDocumentPanel:{mount(){throw Error('Must not mount stale panel')}}});
 renderStaffAuthGateView(context);const walk=node=>[node,...node.children.flatMap(walk)],text=walk(context.staffAuthGate).map(n=>n.textContent).join(' ');assert.doesNotMatch(text,/SYNTHETIC PRIVATE CORE SUMMARY/);assert.match(text,/El expediente o la sesión cambió/);assert.ok(walk(context.staffAuthGate).some(n=>n.textContent==='Reintentar'));
});

function portfolioViewFixture(t){installDocumentMock(t);const{context}=createContext('workspace-unavailable');context.staffAuthSession.snapshot.selectedAgency={agencyId:'agency-a',displayName:'Synthetic agency',membershipId:'synthetic-member',role:'agency_admin',roleLabel:'Admin'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest='agency-a';Object.assign(context,{staffClaimsView:'list',staffClaimsGeneration:1,staffClaimCreate:{open:false},staffClaimsPage:{items:[{id:'61111111-1111-4111-8111-111111111111',clientId:'21111111-1111-4111-8111-111111111111',clientName:'SYNTHETIC PRIVATE PORTFOLIO',lossType:'water',lossDate:'2026-01-15',region:'FL',stage:'review',status:'open'}],nextCursor:'cursor-a'},staffClaimsCursors:[null],staffClaimsQuery:'Synthetic private search',staffClaimsStatus:'open',staffClaimsSort:'updated_desc',staffClaimsLoading:false,staffCapabilitiesVerified:true,staffClaimsPageReadIdentity:{current:()=>true}});const calls=[];context.loadStaffClaimsPage=cursor=>calls.push(['list',cursor]);context.loadStaffClaimDetail=(...args)=>calls.push(['detail',...args]);const walk=node=>[node,...node.children.flatMap(walk)];return{context,calls,nodes:()=>walk(context.staffAuthGate),button(label){return this.nodes().find(n=>n.tagName==='button'&&n.textContent===label)}}}
test('portfolio renderer hides stale rows and filters, recovery resets private query for the new context',t=>{const h=portfolioViewFixture(t);h.context.staffClaimsPageReadIdentity={current:()=>false};renderStaffAuthGateView(h.context);const nodes=h.nodes(),text=nodes.map(n=>n.textContent).join(' ');assert.doesNotMatch(text,/SYNTHETIC PRIVATE PORTFOLIO|Siguiente|Abrir resumen/);assert.equal(nodes.some(n=>n.name==='q'),false);assert.match(text,/La cartera o la sesión cambió/);h.button('Actualizar').listeners.click();assert.equal(h.context.staffClaimsQuery,'');assert.deepEqual(h.calls,[['list',null]])});
test('old portfolio buttons and filter form cannot adopt a replacement page or expired frame',t=>{for(const stale of ['page','identity']){const h=portfolioViewFixture(t);renderStaffAuthGateView(h.context);const open=h.button('Abrir resumen'),next=h.button('Siguiente'),refresh=h.button('Actualizar'),back=h.button('Volver'),form=h.nodes().find(n=>n.tagName==='form');if(stale==='page')h.context.staffClaimsPage={items:[],nextCursor:'new-cursor'};else h.context.staffClaimsPageReadIdentity={current:()=>true};open.listeners.click();next.listeners.click();refresh.listeners.click();back.listeners.click();form.listeners.submit({preventDefault(){}});assert.deepEqual(h.calls,[]);assert.deepEqual(h.context.staffClaimsCursors,[null]);assert.equal(h.context.staffClaimsQuery,'Synthetic private search');assert.equal(h.context.staffClaimsView,'list')}});
test('current next button uses its captured cursor once and cannot later advance a different page',t=>{const h=portfolioViewFixture(t);renderStaffAuthGateView(h.context);const next=h.button('Siguiente');next.listeners.click();assert.deepEqual(h.calls,[['list','cursor-a']]);assert.deepEqual(h.context.staffClaimsCursors,[null,'cursor-a']);next.listeners.click();assert.equal(h.calls.length,1)});
test('portfolio loading disables filters and old callbacks cannot navigate until the request ends',t=>{const h=portfolioViewFixture(t);h.context.staffClaimsLoading=true;renderStaffAuthGateView(h.context);const controls=h.nodes().filter(n=>['input','select'].includes(n.tagName));assert.ok(controls.length>=3);assert.ok(controls.every(n=>n.disabled));const form=h.nodes().find(n=>n.tagName==='form');form.listeners.submit({preventDefault(){}});h.button('Actualizar').listeners.click();assert.deepEqual(h.calls,[])});

for(const mode of ['success','new-pointer','stale','read-denied'])test(`actual Staff renderer coordinates Calendar focus for ${mode} and resumes default focus after disposal`,t=>{
 const doc=installDocumentMock(t),listeners=new Map();doc.activeElement=doc.body;doc.addEventListener=(k,f)=>listeners.set(k,f);doc.removeEventListener=k=>listeners.delete(k);
 const{context}=createContext('workspace-unavailable');context.staffAuthSession.snapshot.selectedAgency={agencyId:'agency-a',displayName:'Synthetic agency',roleLabel:'Admin'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest='agency-a';renderStaffAuthGateView(context);
 let defaults=0,current=true;const other={focus(){defaults++;doc.activeElement=this;listeners.get('focusin')?.({target:this})}};
 const originalQuery=context.staffAuthGate.querySelector.bind(context.staffAuthGate);context.staffAuthGate.querySelector=s=>s==='button:not([disabled]),select'?other:originalQuery(s);
 const panel={dataset:{calendarFocusPanel:'staff'},closest:()=>null,isConnected:true,getClientRects:()=>[{}]},target={dataset:{calendarFocusKey:'filter',calendarFocusFallback:''},closest:()=>null,isConnected:true,getClientRects:()=>[{}],focus(){doc.activeElement=this}};
 panel.querySelectorAll=()=>[target];doc.querySelectorAll=()=>[panel];const origin={dataset:{calendarFocusKey:'notice:open'},closest:()=>panel,isConnected:true,contains:()=>false};doc.activeElement=origin;
 const capture=captureCalendarMutationFocus(doc,()=>current);origin.isConnected=false;doc.activeElement=doc.body;
 if(mode==='new-pointer'){listeners.get('pointerdown')({target:other});doc.activeElement=other;}if(['stale','read-denied'].includes(mode))current=false;
 renderStaffAuthGateView(context);
 if(mode==='success'){assert.equal(defaults,0);assert.equal(doc.activeElement,doc.body);assert.equal(capture.restore(),true);assert.equal(doc.activeElement,target);}
 else{assert.equal(capture.restore(),false);assert.notEqual(doc.activeElement,target);assert.equal(defaults,mode==='new-pointer'?0:1);}
 capture.dispose();assert.equal(hasActiveCalendarReplacementFocus(doc),false);assert.equal(listeners.size,0);const before=defaults;renderStaffAuthGateView(context);assert.equal(defaults,before+1);
});
test('actual Staff renderer mounts the connected notice before autofocus and reuses its current read',async t=>{
 const doc=installDocumentMock(t),{context}=createContext('workspace-unavailable');context.staffAuthSession.snapshot.selectedAgency={agencyId:'agency-a',displayName:'Synthetic agency',roleLabel:'Admin'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest='agency-a';renderStaffAuthGateView(context);
 const notice=new NodeMock('section');notice.ownerDocument=doc;notice.isConnected=true;const reads=[];Object.assign(context,{staffClaimsDetail:{id:'61111111-1111-4111-8111-111111111111'},staffClaimsGeneration:1,staffCalendarPagination:{},staffCapabilitiesVerified:true,staffCalendarRead:true,staffClaimsClientForSession:async()=>({readCalendarReminderBacklog:async args=>{reads.push(args);return{items:[],nextCursor:null,asOf:'2026-11-12T12:00:00.123456Z'}}})});
 context.staffAuthGate.querySelectorAll=selector=>selector==='.ocs-staff-claim-calendar [data-calendar-reminder-notice]'?[notice]:[];const original=context.staffAuthGate.querySelector.bind(context.staffAuthGate);let focused=0;context.staffAuthGate.querySelector=selector=>selector==='button:not([disabled]),select'?{focus(){assert.ok(notice.children.some(n=>n.textContent==='Aviso de recordatorios internos'));focused++;}}:original(selector);
 renderStaffAuthGateView(context);assert.equal(focused,1);await new Promise(r=>setImmediate(r));assert.equal(reads.length,1);renderStaffAuthGateView(context);await new Promise(r=>setImmediate(r));assert.equal(reads.length,1);assert.equal(focused,2);
});

test('actual Staff renderer reveals its authorized default target only when Calendar no longer owns replacement focus',t=>{
 const doc=installDocumentMock(t),{context}=createContext('workspace-unavailable'),listeners=new Map();doc.activeElement=doc.body;doc.addEventListener=(k,f)=>listeners.set(k,f);doc.removeEventListener=k=>listeners.delete(k);doc.defaultView={innerWidth:320,innerHeight:740};
 context.staffAuthSession.snapshot.selectedAgency={agencyId:'agency-a',displayName:'Synthetic agency',roleLabel:'Admin'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest='agency-a';context.staffCalendarRead=false;renderStaffAuthGateView(context);
 const calls=[],card={getBoundingClientRect:()=>({left:14,right:306,top:14,bottom:718})},target={isConnected:true,getClientRects:()=>[{}],getBoundingClientRect:()=>({left:30,right:280,top:-1668,bottom:-1628}),closest:s=>s==='.ocs-staff-auth-card'?card:null,focus(o){calls.push(['focus',o]);doc.activeElement=this;},scrollIntoView(o){calls.push(['scroll',o]);}};
 const original=context.staffAuthGate.querySelector.bind(context.staffAuthGate);context.staffAuthGate.querySelector=s=>s==='button:not([disabled]),select'?target:original(s);
 renderStaffAuthGateView(context);assert.deepEqual(calls,[['focus',{preventScroll:true}],['scroll',{block:'center',inline:'nearest'}]]);
 calls.length=0;const panel={dataset:{calendarFocusPanel:'staff'},getClientRects:()=>[{}],isConnected:true,closest:()=>null},origin={dataset:{calendarFocusKey:'refresh'},closest:()=>panel,isConnected:true,contains:()=>false};doc.activeElement=origin;
 const capture=captureCalendarMutationFocus(doc,()=>true);origin.isConnected=false;doc.activeElement=doc.body;renderStaffAuthGateView(context);assert.deepEqual(calls,[]);capture.dispose();assert.equal(listeners.size,0);
});

test('real Claim assignment renderer preserves public names and differentiates same-prefix members without Task access',t=>{
 const doc=installDocumentMock(t);doc.documentElement={lang:'en'};
 const members=['111111111111','111111111114','111111111115'].map((suffix,i)=>({membershipId:'71111111-1111-4111-8111-'+suffix,role:'agency_admin',displayLabel:i===2?null:'Assistant <Synthetic>'}));let submitted;
 const ctx={staffCapabilitiesVerified:true,staffClaimsGeneration:1,staffAssigneeGeneration:1,staffAuthSession:{snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId:'synthetic-agency',membershipId:'synthetic-member',role:'adjuster'}}},staffCanAssign:true,staffAssignees:members,staffCurrentAssigneeId:members[1].membershipId,staffClaimsDetail:{id:'synthetic-claim',version:1},assignStaffClaim:id=>submitted=id};
 const panel=renderStaffClaimWorkflow(ctx),form=panel.children.find(n=>n.className==='ocs-staff-claim-assignment'),select=form.children[0].children[0],options=select.children.slice(1);
 assert.equal(new Set(options.map(o=>o.textContent)).size,3);assert.deepEqual(options.map(o=>o.value),members.map(m=>m.membershipId));assert.equal(options[1].selected,true);
 assert.equal(options[0].textContent,`Assistant <Synthetic> · Admin · ${members[0].membershipId}`);assert.equal(options[2].textContent,`Unlabeled member · Admin · ${members[2].membershipId}`);assert.ok(options.every(o=>o.attributes['data-portal-translate']==='off'));
 select.value=members[1].membershipId;form.listeners.submit({preventDefault(){}});assert.equal(submitted,members[1].membershipId);
 ctx.staffAssignmentReadBlocked=true;const denied=renderStaffClaimWorkflow(ctx).children.find(n=>n.className==='ocs-staff-claim-assignment');assert.equal(denied.children[0].children[0].children.length,1);assert.equal(denied.children[0].children[0].disabled,true);
});

for(const staffTasksRead of [false,true])test(`real authenticated Staff modal offers one global language control with TasksRead=${staffTasksRead}`,async t=>{const doc=installDocumentMock(t);doc.documentElement={lang:'en'};const{context}=createContext('workspace-unavailable');context.staffAuthSession.snapshot.selectedAgency={agencyId:'agency-a',membershipId:'member-a',role:'adjuster',displayName:'Synthetic agency'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest='agency-a';Object.assign(context,{staffTasksRead,staffCalendarRead:true,changeStaffInterfaceLanguage:async language=>{doc.documentElement.lang=language}});renderStaffAuthGateView(context);const card=context.staffAuthGate.querySelector('.ocs-staff-auth-card');const buttons=card.querySelectorAll('[data-staff-interface-language]');assert.equal(buttons.length,1);assert.equal(card.querySelectorAll('[data-staff-task-language]').length,0);await buttons[0].listeners.click();assert.equal(doc.documentElement.lang,'es');renderStaffAuthGateView(context);assert.equal(card.querySelectorAll('[data-staff-interface-language]')[0],buttons[0]);assert.equal(buttons[0].textContent,'English');});

test('Home opener cannot navigate after the user leaves its originating workspace while its client is pending',async t=>{installDocumentMock(t);const h=createContext('workspace-unavailable'),context=h.context;context.staffAuthSession.snapshot.selectedAgency={agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'adjuster'};let release;context.staffClaimsClientForSession=()=>new Promise(resolve=>release=resolve);const pending=openStaffHome(context);context.staffClaimsView='list';release({});await pending;assert.equal(context.staffHomeWorkspace,undefined);assert.equal(h.calls.rendered,undefined)});
test('Home Claim navigation revalidates route after its fresh record read before opening detail',async t=>{installDocumentMock(t);const h=createContext('workspace-unavailable'),context=h.context;context.staffAuthSession.snapshot.selectedAgency={agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'adjuster'};let release,opened=0;context.staffClaimsClientForSession=async()=>({capabilities:async()=>[],home:async()=>({}),read:()=>new Promise(resolve=>release=resolve)});context.loadStaffClaimDetail=async()=>opened++;await openStaffHome(context);const view=context.staffHomeWorkspace;t.after(()=>view.dispose());const pending=view.controller.open('claim',{id:'91111111-1111-4111-8111-111111111111'});context.staffClaimsView='home';release({clientId:'21111111-1111-4111-8111-111111111111'});await pending;assert.equal(opened,0)});

test('Home refresh invalidates an earlier Claim navigation even while the same session and route remain active',async t=>{installDocumentMock(t);const h=createContext('workspace-unavailable'),context=h.context;context.staffAuthSession.snapshot.selectedAgency={agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'adjuster'};let release,opened=0;context.staffClaimsClientForSession=async()=>({capabilities:async()=>[],home:async()=>({}),read:()=>new Promise(resolve=>release=resolve)});context.loadStaffClaimDetail=async()=>opened++;await openStaffHome(context);const view=context.staffHomeWorkspace;t.after(()=>view.dispose());const pending=view.controller.open('claim',{id:'91111111-1111-4111-8111-111111111111'});await view.controller.refresh();release({clientId:'21111111-1111-4111-8111-111111111111'});await pending;assert.equal(opened,0);assert.equal(context.staffClaimsView,'agency-home')});

test('Claim assignment keeps an unloaded current member selected and cannot submit the first eligible member by accident',t=>{
 installDocumentMock(t);const current='71111111-1111-4111-8111-000000000060',other='71111111-1111-4111-8111-000000000001',submitted=[];
 const ctx={staffCapabilitiesVerified:true,staffClaimsGeneration:1,staffAssigneeGeneration:1,staffAuthSession:{snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId:'synthetic-agency',membershipId:'synthetic-member',role:'adjuster'}}},staffCanAssign:true,staffAssignees:[{membershipId:other,role:'adjuster',displayLabel:'First eligible'}],staffCurrentAssigneeId:current,staffClaimsDetail:{id:'synthetic-claim',version:1},assignStaffClaim:id=>submitted.push(id)};
 const panel=renderStaffClaimWorkflow(ctx),form=panel.children.find(n=>n.className==='ocs-staff-claim-assignment'),select=form.children[0].children[0],submit=form.children[1],placeholder=select.children.find(n=>n.value===current);
 assert.ok(placeholder,'the current member has an explicit out-of-page option');assert.equal(select.value,current);assert.equal(placeholder.selected,true);assert.equal(submit.disabled,true);form.listeners.submit({preventDefault(){}});assert.deepEqual(submitted,[]);
 select.value=other;select.listeners.change();assert.equal(submit.disabled,false);form.listeners.submit({preventDefault(){}});assert.deepEqual(submitted,[other]);
 ctx.staffAssignees.push({membershipId:current,role:'adjuster',displayLabel:'Actual current'});const refreshed=renderStaffClaimWorkflow(ctx).children.find(n=>n.className==='ocs-staff-claim-assignment'),fresh=refreshed.children[0].children[0];assert.equal(fresh.value,current);assert.equal(fresh.children.find(n=>n.value===current).textContent.startsWith('Actual current'),true);
});
test('authenticated Home notices a license-only pending marker after reload without restoring private fields',async t=>{const doc=installDocumentMock(t);doc.documentElement={lang:'en'};const {context}=createContext('workspace-unavailable'),agencyId='11111111-1111-4111-8111-111111111111',membershipId='71111111-1111-4111-8111-111111111111',target='81111111-1111-4111-8111-111111111111',data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},old=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:storage});t.after(()=>{if(old)Object.defineProperty(globalThis,'sessionStorage',old);else delete globalThis.sessionStorage});context.staffAuthSession.snapshot.selectedAgency={agencyId,membershipId,role:'agency_admin'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest=agencyId;const{createLicenseWriteJournal}=await import('./license-write-journal.js');createLicenseWriteJournal({getContext:()=>context.staffAuthSession.snapshot}).retain({kind:'update',key:target,membershipId:target,licenseId:target,version:1,historyVersion:null,digest:'a'.repeat(64)});const before=JSON.stringify([...data]);renderStaffAuthGateView(context);const text=context.staffAuthGate.querySelectorAll('*').map(v=>v.textContent).join(' ');assert.match(text,/A team change is pending/);assert.doesNotMatch(text,/region|expiresAt|validFrom/);assert.equal(JSON.stringify([...data]),before);storage.getItem=()=>{throw Error('blocked')};renderStaffAuthGateView(context);assert.match(context.staffAuthGate.querySelectorAll('*').map(v=>v.textContent).join(' '),/Team changes require safe storage access/);assert.equal(JSON.stringify([...data]),before)});
test('authenticated Home notices invitation-only correlation after reload without exposing its fields',async t=>{const doc=installDocumentMock(t);doc.documentElement={lang:'en'};const{context}=createContext('workspace-unavailable'),agencyId='11111111-1111-4111-8111-111111111111',membershipId='71111111-1111-4111-8111-111111111111',key='81111111-1111-4111-8111-111111111111',data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},old=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:storage});t.after(()=>{if(old)Object.defineProperty(globalThis,'sessionStorage',old);else delete globalThis.sessionStorage});context.staffAuthSession.snapshot.selectedAgency={agencyId,membershipId,role:'agency_admin'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest=agencyId;const{createInvitationWriteJournal}=await import('./invitation-write-journal.js');createInvitationWriteJournal({getContext:()=>context.staffAuthSession.snapshot}).retain({kind:'create',draftId:null,version:null,key,digest:'a'.repeat(64)});const before=JSON.stringify([...data]);renderStaffAuthGateView(context);assert.match(context.staffAuthGate.querySelectorAll('*').map(n=>n.textContent).join(' '),/A team change is pending/);assert.equal(JSON.stringify([...data]),before);storage.getItem=()=>{throw Error('blocked')};renderStaffAuthGateView(context);assert.match(context.staffAuthGate.querySelectorAll('*').map(n=>n.textContent).join(' '),/Team changes require safe storage access/);assert.equal(JSON.stringify([...data]),before)});

test('authenticated Home notices label-restore-only correlation after reload without exposing its fields',async t=>{const doc=installDocumentMock(t);doc.documentElement={lang:'en'};const{context}=createContext('workspace-unavailable'),agencyId='11111111-1111-4111-8111-111111111111',membershipId='71111111-1111-4111-8111-111111111111',key='81111111-1111-4111-8111-111111111111',data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},old=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:storage});t.after(()=>{if(old)Object.defineProperty(globalThis,'sessionStorage',old);else delete globalThis.sessionStorage});context.staffAuthSession.snapshot.selectedAgency={agencyId,membershipId,role:'agency_admin'};context.staffAuthSession.snapshot.agencyProfile={companyProfile:{legalName:'Synthetic agency'}};context.staffAgencyProfileRequest=agencyId;const{createMembershipLabelRestoreJournal}=await import('./membership-label-restore-journal.js');createMembershipLabelRestoreJournal({getContext:()=>context.staffAuthSession.snapshot}).retain({membershipId:key,version:3,historyVersion:2,key,digest:'a'.repeat(64)});const before=JSON.stringify([...data]);renderStaffAuthGateView(context);assert.match(context.staffAuthGate.querySelectorAll('*').map(n=>n.textContent).join(' '),/A team change is pending/);assert.equal(JSON.stringify([...data]),before);storage.getItem=()=>{throw Error('blocked')};renderStaffAuthGateView(context);assert.match(context.staffAuthGate.querySelectorAll('*').map(n=>n.textContent).join(' '),/Team changes require safe storage access/);assert.equal(JSON.stringify([...data]),before)});

for(const changed of['profile','selection','role'])test('Home admission across initial profile publication preserves exact identity: '+changed,async t=>{
 installDocumentMock(t);const {context}=createContext('workspace-unavailable'),selected={agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'adjuster'},source={mode:'workspace-unavailable',selectedAgency:selected,agencies:[selected],agencyProfile:null};context.staffAuthSession.snapshot=source;let release,acquisitions=0;context.staffClaimsClientForSession=()=>{acquisitions++;const owner=context.staffAuthSession.snapshot,client={capabilities:async()=>{if(context.staffAuthSession.snapshot!==owner)throw Error('stale client lease');return[]},home:async()=>({})};return acquisitions===1?new Promise(r=>release=()=>r(client)):Promise.resolve(client)};const opening=openStaffHome(context);const next={...source,agencies:[...source.agencies],agencyProfile:{id:selected.agencyId}};if(changed==='selection')next.selectedAgency={...selected};if(changed==='role')selected.role='accounting';context.staffAuthSession.snapshot=next;release();await opening;if(changed==='profile'){assert.ok(context.staffHomeWorkspace);assert.equal(context.staffClaimsView,'agency-home');assert.equal(acquisitions,2);assert.equal(await context.staffHomeWorkspace.controller.refresh(),true);assert.equal(context.staffHomeWorkspace.controller.state.verified,true);context.staffHomeWorkspace.dispose()}else assert.equal(context.staffHomeWorkspace,undefined);
});

for(const changed of['profile-before-client','profile-during-capabilities','selection','role'])test('Directory initial profile handoff retains current identity and current client: '+changed,async t=>{
 installDocumentMock(t);const {context}=createContext('workspace-unavailable'),selected={agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'agency_admin'},source={mode:'workspace-unavailable',selectedAgency:selected,agencies:[selected],agencyProfile:null};context.staffAuthSession.snapshot=source;context.staffAuthGate=new NodeMock();let release,started,acquisitions=0;const entered=new Promise(r=>started=r);context.staffClaimsClientForSession=()=>{acquisitions++;const owner=context.staffAuthSession.snapshot,client={mitigationPartners:()=>({list:async()=>({items:[],nextCursor:null})}),readCapabilitiesSnapshot:async()=>{if(context.staffAuthSession.snapshot!==owner)throw Error('stale client lease');if(changed==='profile-during-capabilities'&&owner===source){started();await new Promise(r=>release=r)}return{role:'agency_admin',capabilities:['agency.access.manage']}}};if(acquisitions===1&&changed!=='profile-during-capabilities')return new Promise(r=>release=()=>r(client));return Promise.resolve(client)};
 const opening=openStaffMitigationDirectory(context);if(changed==='profile-during-capabilities')await entered;const next={...source,agencies:[...source.agencies],agencyProfile:{id:selected.agencyId}};if(changed==='selection')next.selectedAgency={...selected};if(changed==='role')selected.role='adjuster';context.staffAuthSession.snapshot=next;release();await opening;if(changed.startsWith('profile')){assert.ok(context.staffAuthGate._mitigationDirectory);assert.equal(context.staffClaimsView,'mitigation-directory');assert.equal(acquisitions,2);assert.equal(await context.staffAuthGate._mitigationDirectory.controller.refresh(),true);context.staffAuthGate._mitigationDirectory.dispose()}else assert.equal(context.staffAuthGate._mitigationDirectory,undefined);
});

for(const change of['profile','selection','role','route'])test('Home waits for the already running agency profile publication before capturing its mounted owner: '+change,async t=>{
 installDocumentMock(t);const {context}=createContext('workspace-unavailable'),selected={agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'adjuster'},source={mode:'workspace-unavailable',selectedAgency:selected,agencies:[selected],agencyProfile:null};context.staffAuthSession.snapshot=source;let release,acquisitions=0;const promise=new Promise(r=>release=r);context.staffAgencyProfilePending={selectedAgency:selected,promise};context.staffClaimsClientForSession=async()=>{acquisitions++;const owner=context.staffAuthSession.snapshot;return{capabilities:async()=>{assert.equal(context.staffAuthSession.snapshot,owner);return[]},home:async()=>({})}};
 const opening=openStaffHome(context);await new Promise(r=>setTimeout(r,10));assert.equal(context.staffHomeWorkspace,undefined);assert.equal(acquisitions,0);const next={...source,agencies:[...source.agencies],agencyProfile:{id:selected.agencyId}};if(change==='selection')next.selectedAgency={...selected};if(change==='role')selected.role='accounting';if(change==='route')context.staffClaimsView='list';context.staffAuthSession.snapshot=next;release();await opening;if(change==='profile'){assert.ok(context.staffHomeWorkspace);assert.equal(await context.staffHomeWorkspace.controller.refresh(),true);context.staffHomeWorkspace.dispose()}else assert.equal(context.staffHomeWorkspace,undefined);
});

for(const unavailable of[true,false])test('optional shell profile differentiates restricted metadata from a transient failure: '+unavailable,async t=>{
 installDocumentMock(t);const {context}=createContext('workspace-unavailable'),selected={agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'accounting',displayName:'Synthetic Accounting',roleLabel:'Accounting'};context.staffAuthSession.snapshot={mode:'workspace-unavailable',selectedAgency:selected,agencies:[selected],agencyProfile:null};context.staffAuthSession.loadSelectedAgencyProfile=async()=>({ok:false,unavailable,error:unavailable?'':'Synthetic profile service failed'});renderStaffAuthGateView(context);await context.staffAgencyProfilePending.promise;renderStaffAuthGateView(context);const nodes=context.staffAuthGate.querySelectorAll('*'),text=nodes.map(n=>n.textContent).join(' ');assert.equal(text.includes('Reintentar perfil'),!unavailable);assert.equal(text.includes('Cargando perfil de la agencia'),false);assert.equal(text.includes('Synthetic profile service failed'),!unavailable);assert.ok(nodes.some(n=>Object.hasOwn(n.dataset,'staffFinanceOpen')));
});
test('same agency with a new membership owner verifies optional profile again and ignores the old result',async t=>{
 installDocumentMock(t);const {context}=createContext('workspace-unavailable'),selected={agencyId:'11111111-1111-4111-8111-111111111111',membershipId:'71111111-1111-4111-8111-111111111111',role:'accounting',displayName:'Synthetic Accounting',roleLabel:'Accounting'};context.staffAuthSession.snapshot={mode:'workspace-unavailable',selectedAgency:selected,agencies:[selected],agencyProfile:null};let release,n=0;context.staffAuthSession.loadSelectedAgencyProfile=()=>{n++;return n===1?new Promise(r=>release=r):Promise.resolve({ok:false,unavailable:true,error:''});};renderStaffAuthGateView(context);const old=context.staffAgencyProfilePending;const replacement={...selected,membershipId:'71111111-1111-4111-8111-111111111112'};context.staffAuthSession.snapshot={...context.staffAuthSession.snapshot,selectedAgency:replacement};renderStaffAuthGateView(context);const fresh=context.staffAgencyProfilePending;assert.notEqual(old,fresh);await fresh.promise;release({ok:false,error:'Old profile error must not surface'});await old.promise;assert.equal(context.staffAuthGate._optionalProfileUnavailable,replacement);assert.equal(context.staffAgencyProfileError,'');assert.equal(n,2);
});
