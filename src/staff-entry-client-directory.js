import {renderStaffClientTable} from './staff-client-table.js';
import {canAccessCustomerTab} from './customer-tab-permissions.js';
import {readStaffClientRelationPage,staffClientRelationStatuses} from './staff-client-relations-controller.js';
import {renderStaffEntryClaimSummary} from './staff-entry-claim-summary.js';

import {createClientIntakeJournal} from './staff-client-create-recovery.js';
import {createClientUpdateJournal} from './client-update-journal.js';
import {clientContextLabel,clientContextRowAllowed,clientSourceAvailable,openClientContextSource} from './staff-entry-client-context.js';
import {clientAssetId} from './staff-client-asset-sdk.js';
import {openStaffAssetMaintenance} from './staff-entry-asset-maintenance.js';
import {openStaffHolderMaintenance} from './staff-entry-holder-maintenance.js';
import {openStaffPolicyCarrier} from './staff-entry-policy-carrier.js';
import {openStaffMortgageDetail, mortgageLabel} from './staff-entry-client-mortgage.js';
import {createClientAssetJournal} from './staff-client-asset-journal.js';
import {createStaffClientPersonalViewController} from './staff-client-personal-view-controller.js';
import {beginPersonalViewRender,renderPersonalViewPanel} from './staff-personal-view-panel.js';
import {sharedViewsBlocked} from './staff-shared-view-launcher.js';
import {STAFF_CLIENT_VIEW_COLUMNS,isStaffClientCustomColumn} from '../packages/ocs-domain/src/staff-client-views.js';
import {clientPersonalViewText} from './staff-client-personal-view-i18n.js';

const changed=()=>Object.assign(Error('Directory selection changed'),{status:409});
const initial=()=>({path:[null],scope:null});
const tabs=['properties','policies','policyholders','mortgages','claims','tasks','documents','notes','activity'];
export function mountStaffEntryDirectory({workspace,getContext,current,t,clientFor,onSessionExpired,initialClientId=null,initialTab=null,storage=()=>globalThis.sessionStorage,personalViewOptions={},sharedViewOptions={}}){
  const auth=getContext(),agency=auth.selectedAgency,{agencyId,membershipId,role}=agency;
  const doc=workspace.ownerDocument,root=doc.createElement('section');root.dataset.staffDirectory='';
  workspace.append(root);
  let disposed=false,cycle=null,query='',list=initial(),related=initial();
  let propertyScope=null,propertiesPage=null;
  let command=null,selected=null,tab='properties',filter='active';
  let screen='directory',directoryStatus='all',directorySort='name_asc',directoryColumns=['displayName','status'];
  let directoryAuthority=null,directoryGeneration=0,directoryReadVerified=false,directoryLoading=false,directoryRenderState=null,personalViews=null,sharedHost=null,viewsClientAbort=null;
  const live=()=>!disposed&&current()&&getContext()===auth&&auth.selectedAgency===agency&&agency.agencyId===agencyId
    &&agency.membershipId===membershipId&&agency.role===role;
  const viewBlocked=()=>Boolean(personalViews?.busy&&!personalViews.state?.refreshing||sharedViewsBlocked(personalViews));
  const directoryInteractionAllowed=()=>live()&&screen==='directory'&&directoryReadVerified&&!directoryLoading&&!viewBlocked();
  const syncDirectoryControls=()=>{const disabled=directoryLoading||viewBlocked();for(const control of root.querySelectorAll('[data-staff-directory-control]'))control.disabled=disabled;};
  function dropClientViews(){personalViews?.dispose();personalViews=null;sharedHost=null;viewsClientAbort?.abort();viewsClientAbort=null;directoryRenderState=null;}
  function denyClientViews(error){directoryReadVerified=false;directoryLoading=false;directoryAuthority=null;directoryGeneration++;dropClientViews();root.replaceChildren();const notice=el('p',t('No se pudo verificar el acceso actual a los clientes. Vuelve a consultar el directorio.','Current access to clients could not be verified. Read the directory again.'));notice.setAttribute('role','alert');root.append(notice);if(error?.status===401)onSessionExpired();}
  function ensureClientViews(scope,page,caps){
    const authority=JSON.stringify([scope,page.customFieldColumns??null]);
    if(directoryAuthority!==authority){if(directoryAuthority!==null){directoryGeneration++;dropClientViews();}directoryAuthority=authority;}
    if(personalViews&&!personalViews.current())dropClientViews();
    const methods=['listPersonalClientViews','readPersonalClientView','createPersonalClientView','updatePersonalClientView','deletePersonalClientView','readPersonalClientViewCreationIntent','cancelPersonalClientViewCreationIntent'];
    if(!personalViews&&directoryReadVerified&&!directoryLoading){
      viewsClientAbort=new AbortController();const client=clientFor(viewsClientAbort.signal);
      if(!methods.every(key=>typeof client?.[key]==='function')){viewsClientAbort.abort();viewsClientAbort=null;return null;}
      const generation=directoryGeneration,identityCurrent=()=>live(),currentView=()=>live()&&screen==='directory'&&!directoryLoading&&directoryAuthority===authority&&directoryGeneration===generation;
      const identity={agencyId,membershipId,role,current:identityCurrent};
      const configuration=()=>({schemaVersion:directoryColumns.some(isStaffClientCustomColumn)?2:1,q:query,status:directoryStatus,sort:directorySort,columns:[...directoryColumns]});
      const allowed=()=>currentView()&&directoryReadVerified&&directoryAuthority===authority&&caps.capabilities.includes('clients.read');
      const onDenied=error=>denyClientViews(error);
      const controller=createStaffClientPersonalViewController({identity,client,current:currentView,allowed,generation:()=>directoryGeneration,configuration,
        apply:async c=>{if(!currentView())return;query=c.q;directoryStatus=c.status;directorySort=c.sort;directoryColumns=[...c.columns];list=initial();screen='directory';await directory(null,true,true);},
        showColumns:columns=>{if(!currentView())return;const before=directoryColumns.filter(isStaffClientCustomColumn);directoryColumns=[...columns];const after=directoryColumns.filter(isStaffClientCustomColumn);if(JSON.stringify(before)!==JSON.stringify(after)){list=initial();void directory(null,true,true);}else rerenderDirectory();},
      },{...personalViewOptions,storage:personalViewOptions.storage??storage,externallyBlocked:()=>sharedViewsBlocked(personalViews)});
      if(controller&&typeof client.sharedViews==='function')sharedHost={entityType:'client',identity,current:currentView,ready:()=>allowed()&&!controller.busy,generation:()=>directoryGeneration,
        client:async()=>client,configuration,columns:()=>[...STAFF_CLIENT_VIEW_COLUMNS,...(directoryRenderState?.page.customFieldColumns??[]).map(field=>({key:'custom:'+field.fieldKey,label:field.label}))],options:{...sharedViewOptions,storage:sharedViewOptions.storage??storage},
        apply:async c=>{if(!currentView())return;query=c.q;directoryStatus=c.status;directorySort=c.sort;directoryColumns=[...c.columns];list=initial();screen='directory';await directory(null,true,true);},onDenied};
      if(controller){personalViews=controller;controller.subscribe(()=>{if(!controller.state.refreshing)rerenderDirectory();});queueMicrotask(()=>{if(personalViews===controller&&controller.allowed())void controller.refresh();});}
      else{viewsClientAbort.abort();viewsClientAbort=null;sharedHost=null;}
    }
    return personalViews;
  }
  const el=(tag,value)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
  const status=value=>({active:t('Activo','Active'),archived:t('Archivado','Archived'),open:t('Abierto','Open'),
    closed:t('Cerrado','Closed'),in_progress:t('En curso','In progress'),blocked:t('Bloqueada','Blocked'),done:t('Completada','Done'),cancelled:t('Cancelada','Cancelled'),
    metadata_only:t('Solo metadatos','Metadata only'),quarantined:t('En cuarentena','Quarantined'),available_internal:t('Disponible internamente','Available internally'),all:t('Todos','All')})[value];
  const accessible=(kind,caps)=>kind==='mortgages'?caps.capabilities.includes('clients.read')&&(role==='agency_admin'||caps.accessPolicy?.mortgageVisibility==='visible'):kind==='policyholders'?caps.capabilities.includes('clients.read')&&caps.capabilities.includes('claims.write'):
    canAccessCustomerTab(kind,k=>caps.capabilities.includes(k),caps.accessPolicy);
  const statuses=kind=>kind==='policyholders'?['active','archived']:staffClientRelationStatuses(kind);
  const tabLabel=kind=>({properties:t('Propiedades','Properties'),policies:t('Pólizas','Policies'),policyholders:t('Titulares','Policyholders'),mortgages:t('Hipotecas','Mortgages'),tasks:t('Tareas','Tasks'),documents:t('Documentos','Documents'),notes:t('Notas','Notes'),activity:t('Actividad','Activity'),claims:t('Expedientes','Claims')})[kind];
  function button(label,key,action,value=''){
    const b=el('button',label);b.type='button';b.dataset[key]=value;
    if(screen==='directory')b.dataset.staffDirectoryControl='';
    b.disabled=screen==='directory'&&(directoryLoading||viewBlocked());
    b.addEventListener('click',()=>{if(live()&&root.contains(b)&&!b.disabled&&!(screen==='directory'&&viewBlocked()))void action();});
    return b;
  }
  const lookup=(key,value)=>[...root.querySelectorAll('*')].find(n=>Object.hasOwn(n.dataset,key)&&(value===undefined||n.dataset[key]===value));
  function parentButton(){return button(t('Volver al directorio','Back to directory'),'staffDirectoryBackList',()=>directory(selected));}
  function searchForm(){
    const form=el('form'),label=el('label',t('Buscar clientes','Search clients')),input=el('input'),submit=el('button',t('Buscar','Search'));
    input.type='search';input.name='q';input.maxLength=100;input.value=query;input.dataset.staffDirectorySearch='';
    submit.type='submit';form.className='actions';label.append(input);form.append(label);
    const statusLabel=el('label',t('Estado del cliente','Client status')),statusSelect=el('select');statusSelect.dataset.staffDirectoryStatus='';statusSelect.setAttribute('aria-label',t('Estado del cliente','Client status'));
    for(const [value,labelText] of [['all',t('Todos','All')],['active',t('Activos','Active')],['archived',t('Archivados','Archived')]]){const option=el('option',labelText);option.value=value;statusSelect.append(option);}statusSelect.value=directoryStatus;statusLabel.append(statusSelect);form.append(statusLabel);
    const sortLabel=el('label',t('Ordenar clientes','Sort clients')),sortSelect=el('select');sortSelect.dataset.staffDirectorySort='';sortSelect.setAttribute('aria-label',t('Ordenar clientes','Sort clients'));
    for(const [value,labelText] of [['name_asc',t('Nombre A–Z','Name A–Z')],['name_desc',t('Nombre Z–A','Name Z–A')],['newest',t('Más recientes','Newest')]]){const option=el('option',labelText);option.value=value;sortSelect.append(option);}sortSelect.value=directorySort;sortLabel.append(sortSelect);form.append(sortLabel,submit);
    for(const control of [input,statusSelect,sortSelect,submit]){control.dataset.staffDirectoryControl='';control.disabled=directoryLoading||viewBlocked();}
    statusSelect.addEventListener('change',()=>{if(!directoryInteractionAllowed()||!root.contains(form))return;directoryStatus=statusSelect.value;list=initial();void directory();});
    sortSelect.addEventListener('change',()=>{if(!directoryInteractionAllowed()||!root.contains(form))return;directorySort=sortSelect.value;list=initial();void directory();});
    form.addEventListener('submit',e=>{e.preventDefault();if(!directoryInteractionAllowed()||!root.contains(form))return;
      query=input.value.trim();list=initial();void directory();});return form;
  }
  async function authz(client,claim=false){
    const caps=await client.readCapabilitiesSnapshot();
    if(caps.role!==role)throw Object.assign(Error('Membership changed'),{status:401});
    if(!caps.capabilities.includes('clients.read'))throw Object.assign(Error('Client access changed'),{status:403});
    if(claim&&!caps.capabilities.includes('claims.read'))throw Object.assign(Error('Claim access changed'),{status:403,claimOnly:true});
    return {caps,scope:JSON.stringify([caps.accessPolicyVersion,caps.accessPolicy,[...caps.capabilities].sort()])};
  }
  async function run(kind,load,render,extra,onScopeChange,onError,{allowViewRead=false}={}){
    if(!live())return;
    if(kind==='directory'&&viewBlocked()&&!allowViewRead)return;
    if(kind==='directory')directoryLoading=true;
    command?.dispose();command=null;cycle?.abort();const c=new AbortController();cycle=c;
    const owned=()=>live()&&cycle===c&&!c.signal.aborted;
    const guard=()=>{if(!owned())throw changed();};
    const content=el('div'),notice=el('p',t('Consultando…','Loading…'));notice.setAttribute('role','status');content.append(notice);
    root.replaceChildren(...(extra?[extra()]:[]),content);content.setAttribute('aria-busy','true');
    if(kind!=='directory')root.append(parentButton());
    try{
      const api=clientFor(c.signal),before=await authz(api,kind==='claim');guard();
      const value=await load(api,before,guard);guard();
      const after=await authz(api,kind==='claim'||kind==='profile'&&tab==='claims');guard();
      if(after.scope!==before.scope){if(onScopeChange){if(kind==='directory')directoryLoading=false;return onScopeChange();}throw changed();}
      if(kind==='directory')directoryLoading=false;
      content.replaceChildren();content.setAttribute('aria-busy','false');render(content,value,after,owned,api);
    }catch(e){
      if(!owned())return;
      if(kind==='directory'){directoryLoading=false;directoryReadVerified=false;directoryAuthority=null;directoryGeneration++;dropClientViews();}
      content.replaceChildren();content.setAttribute('aria-busy','false');
      if(e.status===401){onSessionExpired();return;}
      if(onError&&await onError(e))return;
      if(kind==='profile'&&['mortgages','tasks','documents','notes','activity'].includes(tab)&&[403,404].includes(e.status)){
        try{const {caps}=await authz(clientFor(c.signal));guard();
          if(!accessible(tab,caps)){tab='properties';filter='active';propertyScope=null;related=initial();return profile();}
        }catch(check){if(!owned())return;if(check.status===401){onSessionExpired();return;}}
      }
      if((kind==='claim'||kind==='profile'&&['claims','policyholders'].includes(tab))&&[403,404].includes(e.status)){
        try{
          const {caps}=await authz(clientFor(c.signal));guard();
          const required=kind==='profile'&&tab==='policyholders'?'claims.write':'claims.read';
          if(!caps.capabilities.includes(required)){
            tab='properties';filter='active';related=initial();
            return profile(null,required==='claims.write'?'policyholders':'claims');
          }
        }catch(check){if(!owned())return;if(check.status===401){onSessionExpired();return;}}
      }
      const denied=[403,404].includes(e.status),msg=el('p',denied?t('No se pudo verificar el acceso a estos registros.','Access to these records could not be verified.'):
        e.status===409?t('La selección cambió. Vuelve a consultarla.','The selection changed. Read it again.'):
        t('No se pudieron consultar los registros.','The records could not be read.'));
      msg.setAttribute('role','alert');msg.tabIndex=-1;content.append(msg);
      if(kind==='directory'){list=initial();content.append(button(t('Volver a consultar','Retry directory'),'staffDirectoryRetry',()=>directory()));}
      msg.focus();
    }
  }
  function checkPage(page,paging,scope){
    if(paging.scope!==null&&paging.scope!==scope||page.items.length>25||new Set(page.items.map(r=>r.id)).size!==page.items.length
      ||page.nextCursor&&paging.path.includes(page.nextCursor))throw changed();
  }
  function navigation(parent,paging,page,refresh,prefix){
    if(paging.path.length>1)parent.append(button(t('Página anterior','Previous page'),prefix+'Previous',()=>{paging.path.pop();return refresh();}));
    if(page.nextCursor)parent.append(button(t('Página siguiente','Next page'),prefix+'Next',()=>{paging.path.push(page.nextCursor);return refresh();}));
  }
  function directory(focusId=null,canRestart=true,fromView=false){
    if(viewBlocked()&&!fromView)return;
    screen='directory';selected=null;propertyScope=null;propertiesPage=null;
    return run('directory',async(api,{scope})=>{
      if(list.scope!==null&&list.scope!==scope)list=initial();
      const cursor=list.path.at(-1),keys=directoryColumns.filter(isStaffClientCustomColumn).map(key=>key.slice(7));
      const options={q:query,status:directoryStatus,sort:directorySort,cursor,limit:25};
      const projected=typeof api.readClientsWithCustomFields==='function';let page=projected?await api.readClientsWithCustomFields(options,keys):await api.readClients(options);
      checkPage(page,list,scope);
      if(projected){
        let fresh;
        try{fresh=await api.readClientsWithCustomFields(options,keys);}
        catch(error){if(cursor!==null&&[400,409].includes(error.status))return {restart:true};throw error;}
        checkPage(fresh,list,scope);
        if(cursor!==null&&JSON.stringify(page.customFieldColumns??null)!==JSON.stringify(fresh.customFieldColumns??null))return {restart:true};
        page=fresh;
      }
      if(cursor!==null&&directoryRenderState&&JSON.stringify(directoryRenderState.page.customFieldColumns??null)!==JSON.stringify(page.customFieldColumns??null))return {restart:true};
      return page;
    },(where,page,{scope,caps},owned,api)=>{
      if(page?.restart){list=initial();void directory(focusId,false,true);return;}
      directoryReadVerified=true;
      ensureClientViews(scope,page,caps);
      list.scope=scope;directoryRenderState={where,page,scope,caps,owned,api};
      renderDirectoryContent(directoryRenderState,focusId);
    },null,canRestart?()=>{list=initial();return directory(null,false,true);}:null,null,{allowViewRead:fromView});
  }
  function rerenderDirectory(){
    if(!directoryRenderState||screen!=='directory'||!directoryReadVerified||directoryLoading)return;
    const search=lookup('staffDirectorySearch'),searchDraft=search?.value,active=doc.activeElement;
    const targetKey=root.contains(active)?Object.entries(active.dataset??{}).find(([key])=>key.startsWith('staffDirectory')&&key!=='staffDirectoryControl'):null;
    const start=active?.selectionStart,end=active?.selectionEnd;
    renderDirectoryContent(directoryRenderState,null,false);
    const refreshedSearch=lookup('staffDirectorySearch');if(searchDraft!==undefined&&refreshedSearch)refreshedSearch.value=searchDraft;
    if(targetKey){const target=lookup(targetKey[0],targetKey[1]);if(target&&!target.disabled){target.focus();
      if(target===refreshedSearch&&Number.isInteger(start))try{target.setSelectionRange(start,end)}catch{}}}
  }
  function renderDirectoryContent({where,page,scope,caps,owned,api},focusId=null,focusSearch=true){
      const finishViews=beginPersonalViewRender(personalViews,doc);
      where.replaceChildren();
      if(caps.capabilities.includes('clients.write')){
        const pending=intakeJournal().read().marker;
        if(!pending||pending.role===role)where.append(button(pending?t('Comprobar confirmación de alta','Check client creation confirmation'):
          t('Crear cliente','Create client'),'staffDirectoryCreate',()=>openCommand('create')));
      }
      where.append(searchForm());
      if(personalViews){const panel=renderPersonalViewPanel(personalViews,{document:doc,columns:[...STAFF_CLIENT_VIEW_COLUMNS,...(page.customFieldColumns??[]).map(field=>({key:'custom:'+field.fieldKey,label:field.label}))],text:clientPersonalViewText,sharedHost,onSharedViewsChange:syncDirectoryControls});if(panel)where.append(panel);}
      where.append(renderStaffClientTable({page,columns:directoryColumns,sort:directorySort,readVerified:true,current:owned,filtered:Boolean(query||directoryStatus!=='all'),
        renderActions:row=>button(t('Ver cliente ','View client ')+row.displayName,'staffDirectoryClient',()=>{
          if(!directoryInteractionAllowed())return;screen='profile';selected=row.id;tab='properties';filter='active';related=initial();return profile();
        },row.id)},doc));
      navigation(where,list,page,()=>directory(),'staffDirectory');
      finishViews();
      if(focusId&&lookup('staffDirectoryClient',focusId))lookup('staffDirectoryClient',focusId).focus();
      else if(focusSearch)lookup('staffDirectorySearch')?.focus();
  }
  async function profileRead(api,id,guard){
    const parent=await api.readClient(id);guard();if(parent.id!==id)throw changed();return parent;
  }
  function profile(focusClaim=null,claimDenied=false,canRestart=true,savedHolder=null,mortgageNotice='',savedMortgage=null,focusControl=null){
    screen='profile';
    const id=selected,target=tab;
    return run('profile',async(api,{scope,caps},guard)=>{
      if(related.scope!==null&&related.scope!==scope)related=initial();
      const parent=await profileRead(api,id,guard);
      if(!accessible(target,caps))throw Object.assign(Error(),{status:403});
      const propertyAddresses=new Map();
      if(target==='mortgages'&&propertyScope){
        const property=await api.clientAssets().read(id,'property',propertyScope.id);guard();
        if(property.id!==propertyScope.id||property.clientId!==id)throw changed();
        propertyScope=property;propertyAddresses.set(property.id,property.addressLine1);
      }
      const contextPage=['tasks','documents','notes','activity'].includes(target);
      const cursor=related.path.at(-1);
      async function readPage(){
        const result=target==='mortgages'&&propertyScope?await api.readMortgages(propertyScope.id,{status:filter,cursor,limit:25}):
          await readStaffClientRelationPage(api,id,target==='policyholders'?'profile':target,cursor,filter,caps.capabilities);
        guard();checkPage(result,related,scope);return result;
      }
      let page;
      try{
        page=await readPage();
        if(contextPage){
          if((await profileRead(api,id,guard)).version!==parent.version)throw changed();
          // Row visibility can change independently from the client and the
          // member's capabilities. Adopt only the newer exact filtered page.
          page=await readPage();
          if(cursor!==null&&!page.items.length&&canRestart)return {restart:true};
        }
      }catch(e){
        guard();
        if(contextPage&&cursor!==null&&canRestart&&[400,409].includes(e.status))return {restart:true};
        throw e;
      }
      if(page.items.some(row=>(target==='mortgages'?propertyScope&&row.propertyId!==propertyScope.id:!['notes','activity'].includes(target)&&row.clientId!==id)||
        target!=='activity'&&filter!=='all'&&row.status!==filter||!clientContextRowAllowed(target,row,caps)))throw changed();
      if(target==='mortgages'&&!propertyScope){
        // The relation DTO has a property ID but no client ID. Verify each
        // distinct parent before showing any lender from this page.
        const propertyIds=[...new Set(page.items.map(item=>item.propertyId))];
        for(let i=0;i<propertyIds.length;i+=4){
          const parents=await Promise.all(propertyIds.slice(i,i+4).map(key=>api.clientAssets().read(id,'property',key)));guard();
          if(parents.some((p,index)=>p.clientId!==id||p.id!==propertyIds[i+index]))throw changed();
          for(const p of parents)propertyAddresses.set(p.id,p.addressLine1);
        }
      }
      if(!contextPage&&(await profileRead(api,id,guard)).version!==parent.version)throw changed();
      return {parent,page,propertyAddresses};
    },(where,{parent,page,propertyAddresses,restart},{scope,caps})=>{
      if(restart){related=initial();void profile(focusClaim,claimDenied,false,savedHolder,t('La lista cambió. Se muestra la primera página.','The list changed. Showing the first page.'),savedMortgage);return;}
      related.scope=scope;
      if(savedMortgage&&target==='mortgages'&&!page.items.some(item=>item.id===savedMortgage.id)){
        void mortgage(savedMortgage,false,mortgageNotice);return;
      }
      const article=el('article'),heading=el('h3',parent.displayName);heading.tabIndex=-1;article.dataset.staffDirectoryProfile=id;
      article.append(heading,el('p',status(parent.status)));
      if(mortgageNotice){const notice=el('p',mortgageNotice);notice.setAttribute('role','status');article.append(notice);}
      if(claimDenied){const note=el('p',claimDenied==='policyholders'?t('El acceso a titulares cambió.','Policyholder access changed.'):t('El acceso a expedientes cambió.','Claim access changed.'));note.setAttribute('role','status');article.append(note);}
      if(savedHolder&&target==='policyholders'){const notice=el('p',t('Titular guardado.','Policyholder saved.'));notice.setAttribute('role','status');article.append(notice);}
      if(caps.accessPolicy?.clientContactVisibility==='visible'){
        for(const [label,value] of [[t('Correo','Email'),parent.email],[t('Teléfono','Phone'),parent.phone]])if(value)article.append(el('p',label+' · '+value));
      }
      const canWrite=caps.capabilities.includes('clients.write'),update=updateJournal().read(),asset=assetJournal(id).read();
      const actions=el('div');actions.className='actions';
      if(update.marker?.clientId===id)actions.append(button(t('Comprobar corrección pendiente','Check pending profile change'),
        'staffDirectoryUpdateRecover',()=>openCommand('updateRecovery')));
      if(canWrite&&!update.marker)actions.append(button(t('Corregir perfil','Edit profile'),'staffDirectoryEdit',()=>openCommand('edit')));
      const createAsset=canWrite&&parent.status==='active'&&!asset.marker;
      if(target==='tasks'&&parent.status==='active'&&caps.capabilities.includes('tasks.write')&&!asset.marker&&!asset.error)
        actions.append(button(t('Crear tarea del cliente','Create client task'),'staffDirectoryNewTask',()=>openCommand('task')));
      if(asset.marker?.entity==='task'&&accessible('tasks',caps))
        actions.append(button(t('Consultar alta de tarea pendiente','Check pending task creation'),'staffDirectoryTaskRecover',()=>openCommand('taskRecovery')));
      if(createAsset){
        actions.append(button(t('Crear propiedad','Create property'),'staffDirectoryNewProperty',()=>openCommand('property')));
        if(caps.capabilities.includes('claims.write'))actions.append(button(t('Crear titular','Create policyholder'),'staffDirectoryNewHolder',()=>openCommand('policyholder')));
      }
      const pendingAsset=asset.marker;
      if(canWrite&&pendingAsset?.kind==='update'&&['property','policyholder'].includes(pendingAsset.entity)&&
        (pendingAsset.entity==='property'||accessible('policyholders',caps))){
        actions.append(button(t('Consultar actualización pendiente','Check pending update'),'staffAssetRecover',()=>{
          if(!assetJournal(id).matches(pendingAsset))return profile();
          const section=pendingAsset.entity==='property'?'properties':'policyholders';
          if(tab!==section){tab=section;filter='active';related=initial();}
          return maintenance(pendingAsset.entity,{id:pendingAsset.targetId},pendingAsset);
        }));
      }
      if(canRecoverAsset(asset.marker,caps))actions.append(button(t('Comprobar registro pendiente','Check pending record'),'staffDirectoryAssetRecover',()=>openCommand('assetRecovery')));
      const m=asset.marker;
      if(canWrite&&m?.entity==='policy'&&m.kind==='update'){
        actions.append(button(t('Comprobar actualización de póliza','Check policy update'),'staffPolicyCarrierRecover',()=>{
          if(!assetJournal(id).matches(m))return profile();
          if(tab!=='policies'){tab='policies';propertyScope=null;filter='active';related=initial();}
          return policy({id:m.targetId},m);
        }));
      }
      if(accessible('mortgages',caps)&&canWrite&&m?.entity==='mortgage'&&['create','update'].includes(m.kind)){
        const creation=m.kind==='create';
        if(creation){const note=el('p',t('Hay un alta hipotecaria pendiente de confirmación para este cliente.','A mortgage creation for this client is awaiting confirmation.'));note.setAttribute('role','status');actions.append(note);}
        actions.append(button(creation?t('Consultar resultado del alta hipotecaria','Check mortgage creation result'):t('Comprobar la corrección hipotecaria','Check mortgage correction'),'staffMortgageRecover',()=>{
          if(!assetJournal(id).matches(m))return profile();
          if(tab!=='mortgages'){
            if(target==='properties'&&!propertiesPage)propertiesPage={filter,related};
            if(!propertiesPage)propertiesPage={filter:'active',related:initial()};
            tab='mortgages';propertyScope=creation?{id:m.propertyId}:null;filter='active';related=initial();
          }
          return mortgage({id:m.targetId,propertyId:m.propertyId},true);
        }));
      }
      article.append(actions);
      const group=el('div');group.className='actions';group.setAttribute('role','group');group.setAttribute('aria-label',t('Registros del cliente','Client records'));
      for(const kind of tabs.filter(k=>accessible(k,caps))){
        const pick=button(tabLabel(kind),'staffDirectoryTab',()=>{propertyScope=null;propertiesPage=null;tab=kind;filter=statuses(kind)[0];related=initial();return profile();},kind);
        pick.setAttribute('aria-pressed',String(kind===target));group.append(pick);
      }
      article.append(group);
      if(target==='mortgages'&&propertyScope){
        article.append(el('h4',propertyScope.addressLine1),button(t('Volver a propiedades','Back to properties'),'staffMortgageBackProperties',()=>{
          const id=propertyScope.id;tab='properties';filter=propertiesPage.filter;related=propertiesPage.related;propertyScope=null;propertiesPage=null;return profile(id,false,true,null,'',null,'staffDirectoryPropertyMortgages');
        }));
        if(createAsset&&!asset.error&&accessible('mortgages',caps)&&propertyScope.status==='active')
          article.append(button(t('Registrar hipoteca','Add mortgage'),'staffDirectoryNewMortgage',()=>openCommand('mortgage',propertyScope.id),propertyScope.id));
      }
      const label=el('label',t('Estado del registro','Record status')),options=el('select');
      for(const value of statuses(target)){const opt=el('option',status(value));opt.value=value;options.append(opt);}
      options.value=filter;options.dataset.staffDirectoryRelationStatus='';label.append(options);if(statuses(target).length>1)article.append(label);
      options.addEventListener('change',()=>{if(!live()||!root.contains(options)||!statuses(target).includes(options.value))return;
        filter=options.value;related=initial();void profile();});
      const rows=el('ul');
      for(const row of page.items){
        const li=el('li');li.dataset.staffDirectoryRelated=row.id;
        if(target==='tasks')li.append(button(row.title,'staffDirectoryTask',()=>directTask(row.id),row.id),el('p',status(row.status)));
        else if(['documents','notes','activity'].includes(target)){
          const title=target==='documents'?row.fileName:target==='notes'?row.title:row.eventType;
          if(clientSourceAvailable(target,row,caps))li.append(button(title,'staffDirectorySource',()=>contextSource(row),row.id));
          else li.append(el('strong',title));
          li.append(el('p',target==='activity'?[row.occurredAt,clientContextLabel(row.result,t)].join(' · '):
            [status(row.status),clientContextLabel(row.classification,t)].join(' · ')));
        }
        else if(target==='claims')li.append(button(row.claimNumber,'staffDirectoryClaim',()=>openClaim(id,row),row.id),el('p',row.stage+' · '+status(row.status)));
        else if(target==='policyholders'){li.append(button(row.displayName+' · '+row.id,'staffDirectoryHolder',()=>maintenance('policyholder',row),row.id));li.tabIndex=-1;}
        else if(target==='mortgages'){
          const ref=propertyAddresses.get(row.propertyId)+' · '+row.id;
          const pick=button(row.lenderName,'staffDirectoryMortgage',()=>mortgage(row),row.id);
          pick.setAttribute('aria-label',row.lenderName+' · '+ref);
          li.append(pick,el('p',ref),el('p',[mortgageLabel(row.loanStatus,t),mortgageLabel(row.escrowStatus,t),row.lastVerifiedOn].filter(Boolean).join(' · ')));
        }
        else if(target==='properties')li.append(button(row.addressLine1+' · '+row.id,'staffDirectoryProperty',()=>maintenance('property',row),row.id),el('p',[row.city,row.region,row.postalCode].join(' · ')));
        else li.append(button(row.carrierName+' · '+row.id,'staffDirectoryPolicy',()=>policy(row),row.id),el('p',t('Vigencia','Effective date')+' · '+row.effectiveDate),...(row.expirationDate?[el('p',t('Vence','Expires')+' · '+row.expirationDate)]:[]));
        if(target==='properties'&&accessible('mortgages',caps))li.append(button(t('Hipotecas de la propiedad','Property mortgages'),'staffDirectoryPropertyMortgages',()=>{
          propertiesPage={filter,related};propertyScope=row;related=initial();filter='active';tab='mortgages';return profile();
        },row.id));
        if(createAsset&&target==='properties'&&row.status==='active')li.append(button(t('Crear póliza vinculada','Create linked policy'),
          'staffDirectoryNewPolicy',()=>openCommand('policy',row.id),row.id));
        rows.append(li);
      }
      article.append(rows, ...(page.items.length?[]:[el('p',t('No hay registros para esta selección.','No records match this selection.'))]));
      navigation(article,related,page,()=>profile(),'staffDirectoryRelated');where.append(article);
      const focus=focusControl?lookup(focusControl,focusClaim)||heading:
        savedHolder&&lookup('staffDirectoryRelated',savedHolder)||focusClaim&&(lookup('staffDirectoryTask',focusClaim)||lookup('staffDirectorySource',focusClaim)||lookup('staffDirectoryMortgage',focusClaim)||lookup('staffDirectoryPolicy',focusClaim)||lookup('staffDirectoryProperty',focusClaim)||lookup('staffDirectoryHolder',focusClaim)||lookup('staffDirectoryPropertyMortgages',focusClaim)||lookup('staffDirectoryClaim',focusClaim))||heading;
      focus.focus();
    },null,canRestart?()=>{related=initial();return profile(null,claimDenied,false,savedHolder,mortgageNotice,savedMortgage);}:null);
  }
  const identity={agencyId,membershipId,role};
  const intakeJournal=()=>createClientIntakeJournal({...identity,current:live,storage});
  const updateJournal=()=>createClientUpdateJournal({getContext,current:live,getStorage:storage});
  const assetJournal=id=>createClientAssetJournal({...identity,clientId:id,current:live,storage});
  function canRecoverAsset(marker,caps){
    return marker?.role===role&&['property','policy','policyholder'].includes(marker.entity)&&marker.kind!=='update'&&caps.capabilities.includes('clients.write')
      &&(marker.entity!=='policyholder'||caps.capabilities.includes('claims.write'));
  }
  function openCommand(kind,propertyId=null){
    const id=selected;
    const back=()=>id?profile():directory();
    screen='command';
    return run('command',async(api,{caps},guard)=>{
      if(['task','taskRecovery'].includes(kind)){
        if(!accessible('tasks',caps)||kind==='task'&&!caps.capabilities.includes('tasks.write')||
          kind==='taskRecovery'&&assetJournal(id).read().marker?.entity!=='task')return null;
      }else if(kind!=='updateRecovery'&&!caps.capabilities.includes('clients.write')||
        kind==='policyholder'&&!caps.capabilities.includes('claims.write'))return null;
      if(kind==='create'){const marker=intakeJournal().read().marker;if(marker&&marker.role!==role)return null;}
      if(kind==='updateRecovery'&&updateJournal().read().marker?.clientId!==id||
        kind==='assetRecovery'&&!canRecoverAsset(assetJournal(id).read().marker,caps))return null;
      const parent=id?await profileRead(api,id,guard):null;
      if(['property','policy','policyholder','task'].includes(kind)&&(parent.status!=='active'||assetJournal(id).read().marker))return null;
      if(kind==='mortgage'){
        if(!accessible('mortgages',caps)||parent.status!=='active'||assetJournal(id).read().marker)return null;
        const property=await api.clientAssets().read(id,'property',propertyId);guard();
        if(property.id!==propertyId||property.clientId!==id||property.status!=='active')return null;
      }
      const {mountStaffDirectoryCommand}=await import('./staff-entry-client-onboarding.js');guard();
      return {api,parent,mountStaffDirectoryCommand};
    },(where,value,{scope,caps},owned)=>{
      if(!value){void back();return;}
      const {api,parent,mountStaffDirectoryCommand}=value;
      const checkScope=async()=>{
        const next=await authz(api);
        if(!owned()||next.scope!==scope)throw Object.assign(Error('Client authority changed'),{status:403});
      };
      command=mountStaffDirectoryCommand({kind,api,parent,propertyId,identity,getContext,current:owned,storage,doc,where,el,t,caps,checkScope,
        onCancel:()=>{if(owned())void back();},
        onSaved:(clientId,target,savedId=null,savedPropertyId=null,savedRecord=null)=>{if(!owned())return;
          if(target==='tasks'){
            if(tab!=='tasks'){tab='tasks';filter='all';related=initial();}
            if(savedId)void directTask(savedId);else void profile();return;
          }
          selected=clientId;tab=target;filter='active';related=initial();
          if(target==='mortgages'&&savedId&&savedPropertyId){
            propertyScope={id:savedPropertyId};
            propertiesPage??={filter:'active',related:initial()};
            if(savedRecord)void mortgage(savedRecord,false,t('Alta hipotecaria confirmada.','Mortgage creation confirmed.'));
            else void profile(savedId);
            return;
          }
          void profile(null,false,true,savedId);},
        onDenied:error=>{if(!owned())return;if(error.status===401)onSessionExpired();else void back();}});
    },null,back);
  }
  function directTask(taskId){
    const id=selected;
    return run('task',async(api,{caps},guard)=>{
      if(!accessible('tasks',caps))throw Object.assign(Error(),{status:403});
      const {mountStaffEntryClaimTasks}=await import('./staff-entry-claim-tasks.js');guard();return {api,mountStaffEntryClaimTasks};
    },(where,{api,mountStaffEntryClaimTasks},scope,owned)=>{
      where.append(button(t('Volver a tareas del cliente','Back to client tasks'),'staffDirectoryBackContext',()=>profile(taskId)));
      command=mountStaffEntryClaimTasks({target:where,client:api,claimId:null,clientId:id,role,current:owned,t,onSessionExpired,getContext,getStorage:storage,
        initialTaskId:taskId,standalone:true,clientWorkspace:true,onClaimAccessLost:()=>{if(owned())void profile();}});
    },null,()=>profile(),async e=>{if([403,404].includes(e.status)){void profile();return true;}return false;});
  }
  function contextSource(row){
    const id=selected,target=tab;
    return openClientContextSource({id,target,row,run,el,t,button,parentRead:profileRead,back:()=>profile(row.id)});
  }
  function maintenance(entity,row,marker=null,returnTo=null){
    const back=returnTo??((notice='')=>profile(row.id,false,true,null,notice,null,entity==='property'?'staffDirectoryProperty':null));
    const options={entity,id:selected,row,marker,run,el,t,button,parentRead:profileRead,journal:assetJournal(selected),authz,back,
      cursor:related.path.at(-1),filter,getContext,current:live,storage};
    if(entity==='policyholder')return openStaffHolderMaintenance(options);
    return openStaffAssetMaintenance({...options,openPolicy:(child,onBack)=>policy(child,null,onBack)});
  }
  function policy(row,marker=null,returnTo=null){
    return openStaffPolicyCarrier({id:selected,row,marker,run,el,t,button,parentRead:profileRead,journal:assetJournal(selected),authz,
      onMaintain:()=>maintenance('policy',row,null,returnTo),back:returnTo??((notice='')=>profile(row.id,false,true,null,notice))});
  }
  function mortgage(row,recover=false,notice=''){
    const id=selected;
    return openStaffMortgageDetail({id,row,recover,notice,run,el,t,button,canRead:caps=>accessible('mortgages',caps),
      parentRead:profileRead,journal:assetJournal(id),authz,back:(notice='',record=null)=>{
        if(record&&tab==='mortgages'&&filter!==record.status){related=initial();filter=record.status;}
        if(record&&row.id===null)return mortgage(record,false,notice);
        return profile(record?.id??row.id,false,true,null,notice,record);
      }});
  }
  function openClaim(id,row){
    return run('claim',async(api,{scope},guard)=>{
      if(related.scope!==scope){
        related=initial();return null;
      }
      const parent=await profileRead(api,id,guard),record=await api.read(row.id,id);guard();
      if(record.id!==row.id||record.clientId!==id||(await profileRead(api,id,guard)).version!==parent.version)throw changed();
      return record;
    },(where,record)=>{
      if(!record){void profile();return;}
      const {list}=renderStaffEntryClaimSummary(doc,record,row.claimNumber,t);list.tabIndex=-1;
      where.append(list,button(t('Actualizar expediente','Refresh claim'),'staffDirectoryRefreshClaim',()=>openClaim(id,row)),button(t('Volver al cliente','Back to client'),'staffDirectoryBackClient',()=>profile(row.id)));list.focus();
    },null,()=>{related=initial();return profile();});
  }
  if(clientAssetId(initialClientId)&&initialTab==='tasks'){selected=initialClientId;tab='tasks';filter='all';void profile();}
  else void directory();
  return {dispose(){disposed=true;screen='disposed';directoryLoading=false;directoryReadVerified=false;directoryGeneration++;dropClientViews();command?.dispose();cycle?.abort();root.remove();}};
}
