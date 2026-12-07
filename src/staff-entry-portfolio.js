import {renderStaffEntryClaimSummary} from './staff-entry-claim-summary.js';
import {hasPendingStaffClaim} from './staff-client-asset-journal.js';
import { readLinkedImportClaim } from './staff-import-claim-reference.js';
import { staffMembershipFetch } from './staff-membership-fetch.js';
import { createStaffClaimsWorkspace } from './staff-claims-workspace.js';
import { claimSharedViewHost } from './staff-shared-view-host.js';
import { renderStaffPortfolioTable } from './staff-portfolio-table.js';
import { renderPersonalViewPanel as renderPersonalViewsEditor } from './staff-personal-view-panel.js';
import { createStaffPersonalViewController } from './staff-personal-view-controller.js';
import { readStaffPortfolioPage } from './staff-portfolio-query.js';
import { STAFF_CLAIM_VIEW_COLUMNS } from '../packages/ocs-domain/src/staff-claim-views.js';
import { isCustomFieldColumn } from '../packages/ocs-domain/src/custom-field-columns.js';

export function mountStaffEntryPortfolio({ workspace, session, current, t, onSessionExpired, importReference=null,homeReference=null }) {
  const doc = workspace.ownerDocument;
  const agency = session.snapshot.selectedAgency;
  const root = doc.createElement('div');
  const result = doc.createElement('div');
  result.tabIndex = -1;
  result.setAttribute('role', 'region');
  result.setAttribute('aria-label', importReference ? t('Expediente del historial de importación','Claim from import history') : t('Resultados de la cartera', 'Portfolio results'));
  const form = doc.createElement('form');
  const label = doc.createElement('label');
  label.textContent = t('Buscar expediente o cliente', 'Search claims or clients');
  const search = doc.createElement('input');
  search.name = 'q';
  search.dataset.staffPortfolioQuery = '';
  search.type = 'search';
  search.maxLength = 100;
  label.append(search);
  const statusLabel=doc.createElement('label');
  statusLabel.textContent=t('Estado del expediente','Claim status');
  const statusFilter=doc.createElement('select');
  statusFilter.name='status';statusFilter.dataset.staffPortfolioStatus='';
  for(const [value,title] of [['',t('Todos','All')],['open',t('Abiertos','Open')],['closed',t('Cerrados','Closed')]]){
    const option=doc.createElement('option');option.value=value;option.textContent=title;statusFilter.append(option);
  }
  statusLabel.append(statusFilter);
  const sortLabel=doc.createElement('label');
  sortLabel.textContent=t('Ordenar expedientes','Sort claims');
  const sortFilter=doc.createElement('select');
  sortFilter.name='sort';sortFilter.dataset.staffPortfolioSort='';
  for(const [value,title] of [
    ['updated_desc',t('Actualización más reciente','Recently updated')],
    ['loss_date_desc',t('Fecha de pérdida: más reciente','Loss date: newest')],
    ['loss_date_asc',t('Fecha de pérdida: más antigua','Loss date: oldest')],
    ['client_asc',t('Cliente: A–Z','Client: A–Z')],
  ]){
    const option=doc.createElement('option');option.value=value;option.textContent=title;sortFilter.append(option);
  }
  sortFilter.value='updated_desc';
  sortLabel.append(sortFilter);
  const submit = doc.createElement('button');
  submit.type = 'submit';
  submit.textContent = t('Buscar', 'Search');
  form.className = 'ocs-staff-portfolio-controls';
  form.append(label,statusLabel,sortLabel,submit);
  const viewsHost=doc.createElement('div');
  viewsHost.dataset.staffPortfolioPersonalViews='';
  viewsHost.setAttribute('aria-label',t('Vistas personales de la cartera','Personal portfolio views'));
  const regularPortfolio=!importReference&&!homeReference;
  if(regularPortfolio)root.append(form,viewsHost);
  root.append(result);
  workspace.append(root);

  let running;
  let panelCycle;
  let panelView;
  let filterDraftRevision=0;
  function retirePanel() {
    panelCycle?.abort();
    panelCycle = undefined;
    panelView?.dispose();
    panelView = undefined;
  }
  function scopedClient(signal, timeoutMs) {
    return createStaffClaimsWorkspace({
      agencyId: agency.agencyId,
      fetchImpl: staffMembershipFetch((path, options) => fetch(path, {
        ...options,
        signal: AbortSignal.any([signal,...(options?.signal?[options.signal]:[]),...(timeoutMs?[AbortSignal.timeout(timeoutMs)]:[])]),
      }), agency.membershipId),
    });
  }
  let query = '',status='',sort='updated_desc',clientFilter=null,pageScope=null;
  let columns=[...STAFF_CLAIM_VIEW_COLUMNS];
  let cursors = [null];
  let disposed = false;
  let returnClaimId=null;
  let pendingViewFocus=null;
  const clearPendingViewFocus=event=>{if(pendingViewFocus&&!viewsHost.contains(event.target))pendingViewFocus=null;};
  doc.addEventListener?.('pointerdown',clearPendingViewFocus,true);
  doc.addEventListener?.('keydown',clearPendingViewFocus,true);
  const viewContext={
    staffAuthSession:session,staffClaimsView:'list',staffCapabilitiesVerified:false,staffClaimsLoading:true,
    staffClaimsGeneration:0,staffClaimsQuery:query,staffClaimsStatus:status,staffClaimsSort:sort,
    staffClaimsClientFilter:clientFilter,staffClaimsColumns:columns,staffClaimsCursors:cursors,
    staffClaimsPage:null,staffClaimsPageReadIdentity:{current:()=>false},staffPersonalClaimViews:null,
    staffClaimsClientForSession:()=>personalViewClient(),
    loadStaffClaimsPage:cursor=>{
      syncViewState();
      if((cursors.at(-1)??null)!==cursor)cursors=[cursor??null];
      viewContext.staffClaimsCursors=cursors;
      page(false);
    },
    clearStaffClaimsWorkspace:()=>{
      viewContext.staffCapabilitiesVerified=false;viewContext.staffClaimsLoading=false;
      viewContext.staffClaimsPage=null;viewContext.staffClaimsPageReadIdentity={current:()=>false};
      viewContext.staffPersonalClaimViews?.dispose();viewContext.staffPersonalClaimViews=null;
      viewsHost.replaceChildren();viewsHost.hidden=true;
      result.replaceChildren();
    },
    renderStaffAuthGate:()=>{
      if(!viewContext.staffCapabilitiesVerified){viewsHost.replaceChildren();viewsHost.hidden=true;
        result.textContent=t('No se pudo autorizar la cartera. Verifica la sesión y vuelve a intentar.','The portfolio could not be authorized. Check the session and try again.');return;}
      renderCurrentPage();
    },
  };
  function button(text, action) {
    const element = doc.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.addEventListener('click', () => {
      if (current() && root.contains(element)) action();
    });
    return element;
  }

  function syncViewState(){
    query=viewContext.staffClaimsQuery??'';status=viewContext.staffClaimsStatus??'';
    sort=viewContext.staffClaimsSort??'updated_desc';clientFilter=viewContext.staffClaimsClientFilter??null;
    columns=[...(viewContext.staffClaimsColumns??STAFF_CLAIM_VIEW_COLUMNS)];
    cursors=[...(viewContext.staffClaimsCursors??[null])];
    search.value=query;statusFilter.value=status;sortFilter.value=sort;
  }

  function personalViewClient(){
    const raw=scopedClient(new AbortController().signal);
    const identity=session.snapshot;
    const sameActor=()=>!disposed&&regularPortfolio&&current()&&session.snapshot===identity
      &&identity.selectedAgency?.agencyId===agency.agencyId
      &&identity.selectedAgency?.membershipId===agency.membershipId
      &&identity.selectedAgency?.role===agency.role;
    const check=async()=>{
      if(!sameActor())throw Object.assign(Error('The portfolio actor changed.'),{status:409});
      const snapshot=await raw.readCapabilitiesSnapshot();
      if(!sameActor())throw Object.assign(Error('The portfolio actor changed.'),{status:409});
      if(snapshot.role!==agency.role)throw Object.assign(Error('The portfolio role changed.'),{status:401});
      if(!snapshot.capabilities.includes('claims.read'))throw Object.assign(Error('Current Claims read permission is required.'),{status:403});
      return snapshot;
    };
    const methods=['listPersonalClaimViews','readPersonalClaimView','createPersonalClaimView',
      'updatePersonalClaimView','deletePersonalClaimView','readPersonalClaimViewCreationIntent',
      'cancelPersonalClaimViewCreationIntent'];
    return Object.freeze({...raw,...Object.fromEntries(methods.map(method=>[method,async(...args)=>{
      const before=await check();
      const value=await raw[method](...args);
      const after=await check();
      if(before.accessPolicyVersion!==after.accessPolicyVersion
        ||before.accessPolicy?.claimScope!==after.accessPolicy?.claimScope
        ||before.accessPolicy?.clientScope!==after.accessPolicy?.clientScope){
        throw Object.assign(Error('The portfolio access scope changed.'),{status:409});
      }
      return value;
    }]))});
  }

  function renderPersonalViewPanel(){
    if(!regularPortfolio||!viewContext.staffCapabilitiesVerified||viewContext.staffClaimsLoading
      ||!viewContext.staffClaimsPageReadIdentity?.current()){
      viewsHost.replaceChildren();viewsHost.hidden=true;return;
    }
    const focused=(viewsHost.contains(doc.activeElement)?doc.activeElement.dataset?.personalViewFocus:null)||pendingViewFocus;
    let controller=viewContext.staffPersonalClaimViews;
    if(controller&&!controller.current()){controller.dispose();controller=null;}
    if(!controller){
      controller=createStaffPersonalViewController(viewContext);
      viewContext.staffPersonalClaimViews=controller;
    }
    const panel=controller?renderPersonalViewsEditor(controller,{document:doc,
      columns:[...STAFF_CLAIM_VIEW_COLUMNS,...(viewContext.staffClaimsPage?.customFieldColumns??[])
        .map(field=>({key:'custom:'+field.fieldKey,label:field.label}))],
      sharedHost:claimSharedViewHost(viewContext,controller),
      hasClientFilter:Boolean(clientFilter),clearClient:()=>controller.clearClient()}):null;
    viewsHost.replaceChildren();viewsHost.hidden=!panel;
    if(panel){panel.dataset.staffPortfolioPersonalViewsPanel='';viewsHost.append(panel);}
    if(focused){const controls=[...viewsHost.querySelectorAll('[data-personal-view-focus]')];
      const target=controls.find(node=>node.dataset.personalViewFocus===focused&&!node.disabled)||controls.find(node=>!node.disabled);
      if(target)target.focus();}
    pendingViewFocus=null;
    if(controller&&!controller.state.loaded&&!controller.busy)void controller.refresh();
  }

  function safeColumnsForPage(pageValue){
    const allowed=new Set([...STAFF_CLAIM_VIEW_COLUMNS,...(pageValue?.customFieldColumns??[]).map(field=>'custom:'+field.fieldKey)]);
    const selected=columns.filter(column=>allowed.has(column));
    const changed=selected.length!==columns.length;
    const controller=viewContext.staffPersonalClaimViews;
    const selectedView=controller?.state.selected;
    const unavailable=selectedView?.configuration?.columns?.some(column=>isCustomFieldColumn(column)&&!allowed.has(column));
    if(changed){
      columns=selected.length?selected:[...STAFF_CLAIM_VIEW_COLUMNS];
      viewContext.staffClaimsColumns=[...columns];
    }
    if(controller&&unavailable)controller.newView();
    else if(controller&&changed)controller.draft({columns:[...columns]});
  }

  function renderCurrentPage(focusResult=false,focusClaimId=null){
    const value=viewContext.staffClaimsPage,active=viewContext.staffClaimsPageReadIdentity?.current;
    if(disposed||!regularPortfolio||!value||!active?.())return;
    result.replaceChildren();
    if(['clients.read','claims.write'].every(key=>viewContext.staffClaimsCapabilities?.includes(key))){
      const create=button(t('Crear expediente','Create claim'),openManualClaim);
      create.dataset.staffManualClaimOpen='';result.append(create);
    }else if(viewContext.staffClaimsCapabilities?.includes('clients.read')&&hasPendingStaffClaim(agency,active)){
      const recover=button(t('Consultar alta pendiente','Check pending claim creation'),()=>openManualClaim(true));
      recover.dataset.staffManualClaimRecoveryOpen='';result.append(recover);
    }
    const tableContext={
      ...viewContext,
      staffClaimsPage:value,staffClaimsPageReadIdentity:viewContext.staffClaimsPageReadIdentity,
      staffClaimsColumns:columns,staffClaimsCursors:cursors,staffClaimsQuery:query,
      staffClaimsStatus:status,staffClaimsSort:sort,staffClaimsClientFilter:clientFilter,
      loadStaffClaimDetail(id,clientId){
        const row=value.items.find(item=>item.id===id&&item.clientId===clientId);
        if(row&&active())detail(id,clientId,row.claimNumber);
      },
    };
    result.append(renderStaffPortfolioTable(tableContext,doc));
    const navigation=doc.createElement('div');navigation.className='actions';
    if(cursors.length>1)navigation.append(button(t('Página anterior','Previous page'),()=>{
      cursors.pop();viewContext.staffClaimsCursors=cursors;page(true);
    }));
    if(value.nextCursor&&!cursors.includes(value.nextCursor))navigation.append(button(t('Página siguiente','Next page'),()=>{
      cursors.push(value.nextCursor);viewContext.staffClaimsCursors=cursors;page(true);
    }));
    result.append(navigation);
    if(focusClaimId){
      const rowButton=[...result.querySelectorAll('[data-staff-claim-open]')]
        .find(node=>node.dataset.staffClaimOpen===focusClaimId);
      if(rowButton)rowButton.focus();else result.focus();
      return;
    }
    if(focusResult)result.focus();
  }

  async function read(operation, display, {requireClient=false,portfolio=false}={}) {
    if (disposed || !current()) return;
    retirePanel();
    running?.abort();
    const cycle = new AbortController();
    running = cycle;
    const active = () => !disposed && current() && running === cycle;
    const timer = setTimeout(() => cycle.abort(), 15000);
    const client = scopedClient(cycle.signal);
    const loading=doc.createElement('p');loading.setAttribute('role','status');
    loading.textContent=t('Consultando…','Loading…');result.replaceChildren(loading);
    result.setAttribute('aria-busy', 'true');
    try {
      const permitted = async () => {
        const caps = await client.readCapabilitiesSnapshot();
        const required=importReference?['claims.read','clients.read','agency.access.manage']:['claims.read',...(requireClient?['clients.read']:[])];
        if (!active() || cycle.signal.aborted || caps.role !== agency.role || !required.every(key=>caps.capabilities.includes(key))) {
          if(homeReference?.source)throw Object.assign(Error('Current claims permission is required.'),{status:caps.role!==agency.role?401:403});
          throw new Error('Current claims permission is required.');
        }
        return caps;
      };
      const before = await permitted();
      if(homeReference&&!homeReference.authorized(before))throw Object.assign(Error('Home reference access changed.'),{status:409});
      const value = await operation(client,cycle.signal,active);
      if (!active()) return;
      const after = await permitted();
      if(homeReference&&!homeReference.authorized(after))throw Object.assign(Error('Home reference access changed.'),{status:409});
      if (before.accessPolicyVersion !== after.accessPolicyVersion || before.accessPolicy.claimScope !== after.accessPolicy.claimScope || requireClient && before.accessPolicy.clientScope!==after.accessPolicy.clientScope) {
        throw new Error('Claims policy changed during the read.');
      }
      if (active()) {
        result.replaceChildren();
        if(portfolio){viewContext.staffClaimsCapabilities=[...after.capabilities];viewContext.staffCapabilitiesVerified=true;}
        display(value, active, after);
      }
    } catch (error) {
      if (!active()) return;
      if(portfolio){
        viewContext.staffClaimsLoading=false;viewContext.staffCapabilitiesVerified=false;
        viewContext.staffClaimsPageReadIdentity={current:()=>false};
        viewContext.staffPersonalClaimViews?.dispose();viewContext.staffPersonalClaimViews=null;
        viewsHost.replaceChildren();viewsHost.hidden=true;
      }
      if (error.status === 401) return void onSessionExpired();
      if(importReference){
        result.dataset.staffImportClaimUnavailable='';
        result.textContent=t('No se pudo verificar el expediente vinculado.','The linked claim could not be verified.');
        result.focus();
        return;
      }
      if(homeReference?.source&&[403,404,409].includes(error.status)){homeReference.onSourceLost();return;}
      if(homeReference){result.textContent=t('No se pudo verificar el expediente de Inicio.','The claim from home could not be verified.');result.focus();return;}
      result.textContent = t('No se pudo verificar el acceso a estos expedientes. Vuelve a buscar.', 'Access to these claims could not be verified. Search again.');
    } finally {
      clearTimeout(timer);
      if (active()) {result.removeAttribute('aria-busy');if(portfolio)viewContext.staffClaimsLoading=false;}
    }
  }

  function detail(id, clientId, selectedNumber, requireClient=false) {
    returnClaimId=id;
    viewContext.staffClaimsGeneration++;
    viewContext.staffClaimsPageReadIdentity={current:()=>false};
    form.hidden=true;viewsHost.hidden=true;
    const load=importReference
      ? (client,signal,live)=>readLinkedImportClaim(client,importReference,signal,live)
      : async client=>({claim:await client.read(id,clientId),selectedNumber});
    void read(load, ({claim,selectedNumber}, detailCurrent,detailCaps) => {
      const currentClientId=claim.clientId;
      const {list,update}=renderStaffEntryClaimSummary(doc,claim,selectedNumber,t);
      const panel = doc.createElement('div');
      const actions = doc.createElement('div');
      actions.className = 'actions';
      async function openPanel(kind,initialTaskId=null) {
        retirePanel();
        const cycle = new AbortController();
        panelCycle = cycle;
        const panelCurrent = () => detailCurrent() && panelCycle === cycle && panel.isConnected;
        panel.textContent = t('Consultando…', 'Loading…');
        try {
          const mount = kind==='holders'?(await import('./staff-entry-claim-holders.js')).mountStaffEntryClaimHolders:
            kind==='policy'?(await import('./staff-entry-claim-policy.js')).mountStaffEntryClaimPolicy:
            kind==='assign'?(await import('./staff-entry-claim-assign.js')).mountStaffEntryClaimAssign:
            kind==='edit'?(await import('./staff-entry-claim-edit.js')).mountStaffEntryClaimEdit:
            kind==='source'?(await import('./staff-entry-home-source.js')).mountStaffEntryActivitySource:
            kind === 'workflow'
            ? (await import('./staff-entry-claim-workflow.js')).mountStaffClaimWorkflow
            : kind === 'documents'
            ? (await import('./staff-entry-claim-documents.js')).mountStaffEntryClaimDocuments
            : (await import('./staff-entry-claim-tasks.js')).mountStaffEntryClaimTasks;
          if (!panelCurrent()) return;
          panel.replaceChildren();
          panelView = mount({
            target: panel, initialTaskId, source:homeReference?.source,authorized:homeReference?.authorized,onSourceLost:homeReference?.onSourceLost,client: scopedClient(cycle.signal,['workflow','source','edit','assign','policy','holders'].includes(kind)?15000:undefined), claimId: claim.id, clientId:currentClientId,
            role: agency.role, current: panelCurrent, getContext: () => session.snapshot,
            t, onSessionExpired, onClaimAccessLost:()=>{if(panelCurrent())detail(id,currentClientId,selectedNumber,requireClient);},
            readSummary:async client=>(await load(client,cycle.signal,panelCurrent)).claim,
            onSummary:fresh=>{if(panelCurrent())update(fresh);},
            onWriteAccessLost:()=>{if(panelCurrent())(kind==='assign'?assignButton:editButton)?.remove();},
            onReadAccessLost:()=>{if(panelCurrent())detail(id,currentClientId,selectedNumber,requireClient);},
            requiredCapabilities:importReference?['agency.access.manage','clients.read']:requireClient?['clients.read']:[],

          });
        } catch {
          if (panelCurrent()) panel.textContent = t('No se pudo abrir esta sección.', 'This section could not be opened.');
        }
      }
      if(importReference||homeReference||detailCaps.capabilities.includes('tasks.read'))actions.append(button(t('Tareas del expediente','Claim tasks'),()=>openPanel('tasks')));
      if(importReference||homeReference||detailCaps.capabilities.includes('documents.read'))actions.append(button(t('Documentos del expediente','Claim documents'),()=>openPanel('documents')));
      let editButton,assignButton;
      if(!homeReference&&!importReference&&['clients.read','claims.write'].every(cap=>detailCaps.capabilities.includes(cap))){
        const holders=button(t('Titulares del expediente','Claim policyholders'),()=>openPanel('holders'));holders.dataset.staffClaimHoldersOpen='';actions.append(holders);
      }
      if(!homeReference&&!importReference&&detailCaps.capabilities.includes('clients.read')){
        const policyButton=button(t('Póliza del expediente','Claim policy'),()=>openPanel('policy'));
        policyButton.dataset.staffClaimPolicyOpen='';actions.append(policyButton);
      }
      if(!homeReference&&!importReference&&detailCaps.capabilities.includes('claims.assign')){
        assignButton=button(t('Reasignar responsable','Reassign claim'),()=>openPanel('assign'));
        assignButton.dataset.staffClaimAssignOpen='';actions.append(assignButton);
      }
      if(!homeReference&&!importReference&&detailCaps.capabilities.includes('claims.write')){
        editButton=button(t('Corregir expediente','Edit claim'),()=>openPanel('edit'));
        editButton.dataset.staffClaimEditOpen='';actions.append(editButton);
      }
      const workflowButton=button(t('Flujo del expediente','Claim workflow'),()=>openPanel('workflow'));
      workflowButton.dataset.staffWorkflowOpen='';actions.append(workflowButton);
      if(!importReference&&!homeReference){
        const refresh=button(t('Actualizar ficha','Refresh claim'),()=>detail(id,currentClientId,selectedNumber,requireClient));refresh.dataset.staffClaimRefresh='';actions.append(refresh);
        const back=button(t('Volver a la cartera', 'Back to portfolio'),()=>{
          const focusId=returnClaimId;returnClaimId=null;page(false,focusId);
        });back.dataset.staffClaimBackPortfolio='';actions.append(back);
      }
      result.append(list, actions, panel);
      result.focus();
      if(homeReference?.source)void openPanel('source');
      else if(homeReference?.taskId)void openPanel('tasks',homeReference.taskId);
    },{requireClient});
  }

  function openManualClaim(recoveryOnly=false){
    viewContext.staffClaimsGeneration++;viewContext.staffClaimsPageReadIdentity={current:()=>false};
    viewsHost.hidden=true;
    void read(()=>import('./staff-entry-manual-claim.js'),({mountStaffManualClaim},live,caps)=>{
      if(!caps.capabilities.includes('clients.read')||(recoveryOnly?!hasPendingStaffClaim(agency,live):!caps.capabilities.includes('claims.write')))return page();
      form.hidden=true;
      const cycle=new AbortController();
      panelCycle=cycle;
      panelView=mountStaffManualClaim({recoveryOnly,root:result,client:scopedClient(cycle.signal,15000),getContext:()=>session.snapshot,
        current:()=>live()&&!cycle.signal.aborted,t,onSessionExpired,onBack:page,
        openDetail:(id,clientId)=>{form.hidden=false;detail(id,clientId,null,recoveryOnly);}
      });
    });
  }
  function page(focusResult=false,focusClaimId=null) {
    if(disposed||!current()||!regularPortfolio)return;
    const draftRevision=filterDraftRevision;
    form.hidden=false;viewsHost.hidden=false;
    viewContext.staffClaimsView='list';viewContext.staffClaimsLoading=true;
    viewContext.staffClaimsGeneration++;
    viewContext.staffClaimsPageReadIdentity={current:()=>false};
    viewContext.staffClaimsQuery=query;viewContext.staffClaimsStatus=status;
    viewContext.staffClaimsSort=sort;viewContext.staffClaimsClientFilter=clientFilter;
    viewContext.staffClaimsColumns=[...columns];viewContext.staffClaimsCursors=cursors;
    if(viewsHost.contains(doc.activeElement))pendingViewFocus=doc.activeElement.dataset?.personalViewFocus??null;
    viewsHost.replaceChildren();
    viewsHost.setAttribute('aria-busy','true');
    for(const control of viewsHost.querySelectorAll('button,input,select'))control.disabled=true;
    const cursor=cursors.at(-1)??null;
    const filters={cursor,q:query,status,sort,...(clientFilter?{clientId:clientFilter}:{})};
    void read(async client=>{
      try{
        let value=await readStaffPortfolioPage(viewContext,client,filters);
        // A retained 200 may carry labels and values from a catalog that changed
        // while it was in flight. A fresh authorized page is the only projection
        // allowed into the table or personal-view editor.
        if(value.customFieldColumns?.length)value=await readStaffPortfolioPage(viewContext,client,filters);
        return value;
      }catch(error){
        if(cursor&&error.status===400){
          // Claim cursors also bind the field catalog. Restart with the current
          // query and order so a revoked column cannot strand the operator on
          // a cursor that the server will never accept again.
          cursors=[null];viewContext.staffClaimsCursors=cursors;pageScope=null;
          page(false,focusClaimId);return null;
        }
        throw error;
      }
    },(value,active,caps)=>{
      const scope=JSON.stringify([caps.accessPolicyVersion,caps.accessPolicy.claimScope,caps.accessPolicy.clientScope]);
      if(cursor&&pageScope!==scope||status&&value.items.some(row=>row.status!==status))throw Error('The requested claim list changed.');
      pageScope=scope;
      viewContext.staffClaimsPage=value;viewContext.staffClaimsLoading=false;
      viewContext.staffClaimsCapabilities=[...caps.capabilities];
      viewContext.staffClaimsPageReadIdentity={current:active};
      safeColumnsForPage(value);
      viewContext.staffClaimsQuery=query;viewContext.staffClaimsStatus=status;
      viewContext.staffClaimsSort=sort;viewContext.staffClaimsClientFilter=clientFilter;
      viewContext.staffClaimsColumns=[...columns];viewContext.staffClaimsCursors=cursors;
      if(filterDraftRevision===draftRevision){
        sortFilter.value=sort;search.value=query;statusFilter.value=status;
      }
      viewsHost.removeAttribute('aria-busy');
      renderPersonalViewPanel();renderCurrentPage(focusResult,focusClaimId);
    },{portfolio:true});
  }
  function applyFilters(focus){
    if(!current()||disposed||!root.contains(form)||!['','open','closed'].includes(statusFilter.value))return;
    if(!['updated_desc','loss_date_desc','loss_date_asc','client_asc'].includes(sortFilter.value))return;
    query=search.value.trim();status=statusFilter.value;sort=sortFilter.value;
    clientFilter=null;cursors=[null];pageScope=null;
    viewContext.staffClaimsQuery=query;viewContext.staffClaimsStatus=status;viewContext.staffClaimsSort=sort;
    viewContext.staffClaimsClientFilter=null;viewContext.staffClaimsCursors=cursors;
    page(focus);
  }
  search.addEventListener('input',()=>{filterDraftRevision++;});
  statusFilter.addEventListener('change',()=>{filterDraftRevision++;applyFilters(false);});
  sortFilter.addEventListener('change',()=>{filterDraftRevision++;applyFilters(false);});
  form.addEventListener('submit',event=>{event.preventDefault();applyFilters(true);});
  if(homeReference)detail(homeReference.claimId,homeReference.clientId);
  else if(importReference)detail(importReference.claimId);
  else {page();search.focus();}
  return { dispose() { disposed = true;viewContext.staffClaimsGeneration++;doc.removeEventListener?.('pointerdown',clearPendingViewFocus,true);doc.removeEventListener?.('keydown',clearPendingViewFocus,true);viewContext.staffPersonalClaimViews?.dispose();retirePanel();running?.abort();search.value='';result.replaceChildren();root.replaceChildren();root.remove(); } };
}
