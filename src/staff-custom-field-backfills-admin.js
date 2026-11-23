import {createBackfillWriter} from './staff-custom-field-backfill-writer.js';
import {normalizeCustomFieldValue} from '../packages/ocs-domain/src/custom-fields.js';
import {bindStaffInterfaceLanguageLabel as bind} from './staff-interface-language-control.js';
import {backfillCopy as copy} from './staff-custom-field-backfill-copy.js';

export function createStaffCustomFieldBackfillsAdmin({client,getContext,getStorage,current=()=>false,externalBlocked=()=>false,onAuthError=()=>{},onChange=()=>{},confirm=message=>globalThis.confirm?.(message)??false}={}){
  const sdk=client.customFieldBackfills();let disposed=false,container=null,epoch=0;
  const s={items:[],cursor:null,status:'all',loaded:false,busy:false,loading:'',error:'',retry:null,message:'',detail:null,detailField:null,creating:false,entity:'client',fields:[],fieldCursor:null,fieldId:'',records:[],recordCursor:null,selected:new Set(),values:new Map(),required:false};
  const writer=createBackfillWriter({client,getContext,getStorage,current:()=>!disposed&&current(),onDenied:deny,onChange:()=>{render();onChange();},onCommitted:async({recordId})=>{clearDraft();s.detail=null;s.detailField=null;await loadList();await openDetail(recordId);if(s.error)throw Error('Confirmed backfill refresh unavailable.');}});
  const live=()=>!disposed&&writer.current(),locked=()=>s.busy||Boolean(s.loading)||writer.view().locked||externalBlocked();
  const fresh=token=>live()&&epoch===token;
  function clearDraft(){s.creating=false;s.fields=[];s.fieldCursor=null;s.fieldId='';s.records=[];s.recordCursor=null;s.selected.clear();s.values.clear();s.required=false;s.retry=null;}
  function deny(error){if(disposed)return;s.items=[];s.detail=null;s.detailField=null;clearDraft();dispose();onAuthError(error);}
  async function permission(token){const caps=await client.readCapabilitiesSnapshot();if(!fresh(token)){if(!live())deny(Object.assign(Error('Backfill context changed.'),{status:403}));return false;}if(caps.role!=='agency_admin'||!caps.capabilities.includes('agency.access.manage'))throw Object.assign(Error('Backfill access changed.'),{status:403});return true;}
  async function read(part,readFn,apply){
    if(!live()||s.loading)return false;const token=epoch;s.loading=part;s.error='';s.retry=null;render();
    try{if(!await permission(token))return false;const value=await readFn();if(!await permission(token))return false;apply(value);return true;}
    catch(error){if(fresh(token)){if([401,403].includes(error?.status))deny(error);else{s.error='failed';s.retry=()=>read(part,readFn,apply);}}return false;}
    finally{if(fresh(token)){s.loading='';render();}}
  }
  function merge(previous,page,cursor){if(cursor&&page.nextCursor===cursor)throw Error('Cursor did not advance.');const ids=new Set(previous.map(x=>x.id));return [...previous,...page.items.filter(x=>!ids.has(x.id))];}
  async function loadList(append=false){const cursor=append?s.cursor:null;return read('list',()=>sdk.list({status:s.status,cursor,limit:25}),page=>{s.items=merge(append?s.items:[],page,cursor);s.cursor=page.nextCursor;s.loaded=true;});}
  async function openDetail(id){if(!live())return;return read('detail',async()=>{const row=await sdk.get(id);let field=null;try{field=await client.getCustomField(row.customFieldId,row.entityType);}catch(error){if(error?.status!==404)throw error;}return{row,field};},({row,field})=>{s.detail=row;s.detailField=field;});}
  async function fields(append=false){const cursor=append?s.fieldCursor:null;return read('fields',()=>client.listCustomFields(s.entity,{status:'active',cursor,limit:25}),page=>{s.fields=merge(append?s.fields:[],page,cursor);s.fieldCursor=page.nextCursor;});}
  async function records(append=false){const cursor=append?s.recordCursor:null;return read('records',()=>s.entity==='client'?client.readClients({status:'active',cursor,limit:25}):client.list({cursor}),page=>{s.records=merge(append?s.records:[],page,cursor);s.recordCursor=page.nextCursor;});}
  async function start(){if(locked())return;clearDraft();s.creating=true;s.detail=null;s.detailField=null;s.message='';await fields();container?.querySelector('[name=backfillField]')?.focus();}
  async function save(form){
    if(!live()||locked()||!form.isConnected||!form.reportValidity())return;
    const field=s.fields.find(f=>f.id===s.fieldId);let items;
    try{if(!field||!s.selected.size||s.selected.size>1000)throw Error();items=[...s.selected].map(recordId=>{const raw=s.values.get(recordId)??'';if(raw==='')throw Error();const typed=field.fieldType==='number'?Number(raw):field.fieldType==='boolean'?raw==='true':raw,value=normalizeCustomFieldValue({...field,required:false},typed);if(value===null)throw Error();return{recordId,value};});}
    catch{s.message='invalid';render();return;}
    const input={kind:'create',targetId:null,version:null,fieldId:field.id,body:{fieldVersion:field.version,makeRequired:s.required,items}};
    const pending=writer.submit(input);clearDraft();s.detail=null;s.detailField=null;s.message='';render();await pending;focusStatus();
  }
  async function transition(kind,decision){
    if(locked()||!s.detail)return;const row=s.detail;
    const confirmKey=kind==='cancel'?'confirmCancel':kind==='decide'?(decision==='approve'?'confirmApprove':'confirmReject'):null;
    if(confirmKey&&!confirm(copy[confirmKey][document.documentElement.lang==='en'?1:0]))return;
    const pending=writer.submit({kind,targetId:row.id,version:row.version,fieldId:null,body:kind==='decide'?{decision}:{}});s.detail=null;s.detailField=null;clearDraft();render();await pending;focusStatus();
  }
  function focusStatus(){if(live())container?.querySelector('[data-backfill-recovery] [role=status]')?.focus();}
  function el(tag,key=null,className=''){const n=document.createElement(tag);n.className=className;if(key)bind(n,{es:copy[key][0],en:copy[key][1]});return n;}
  function literal(tag,value){const n=el(tag);n.setAttribute('data-portal-translate','off');n.textContent=String(value);return n;}
  function button(key,fn,disabled=false){const n=el('button',key,'btn');n.type='button';n.disabled=disabled;n.dataset.backfillFocus=key;n.addEventListener('click',()=>{if(live()&&n.isConnected&&!n.disabled)void fn();});return n;}
  function label(key,input){const n=el('label',null,'staff-custom-field-control');n.append(el('span',key),input);return n;}
  function select(name,entries,value){const n=el('select');n.name=name;for(const [v,k]of entries){const o=el('option',k);o.value=v;n.append(o);}n.value=value;return n;}
  function form(){
    const form=el('form',null,'staff-backfill-form');form.dataset.backfillForm='';
    const entity=select('backfillEntity',[['client','client'],['claim','claim']],s.entity);entity.disabled=locked();entity.addEventListener('change',()=>{if(!live()||!entity.isConnected||locked())return;const value=entity.value;clearDraft();s.creating=true;s.entity=value;void fields();});form.append(label('entity',entity));
    const field=select('backfillField',[['','choose']],s.fieldId);for(const f of s.fields.filter(f=>!f.required)){const o=literal('option',f.label);o.value=f.id;field.append(o);}field.value=s.fieldId;field.required=true;field.disabled=locked();field.addEventListener('change',()=>{if(!live()||!field.isConnected||locked())return;s.fieldId=field.value;s.records=[];s.recordCursor=null;s.selected.clear();s.values.clear();s.required=false;if(s.fieldId)void records();else render();});form.append(label('field',field));
    if(s.fieldCursor)form.append(button('moreFields',()=>fields(true),locked()));
    const chosen=s.fields.find(f=>f.id===s.fieldId);
    if(chosen){
      const records=el('div',null,'staff-backfill-records');
      for(const record of s.records){
        const item=el('div',null,'staff-backfill-record'),include=el('input');include.type='checkbox';include.name='backfillInclude';include.value=record.id;include.checked=s.selected.has(record.id);include.disabled=locked();
        const recordLabel=el('label',null,'staff-backfill-select');recordLabel.append(include,el('span','include'),literal('strong',record.displayName??record.claimNumber));
        let value;if(['boolean','select'].includes(chosen.fieldType)){value=select('backfillValue',[['','chooseValue'],...(chosen.fieldType==='boolean'?[['true','yes'],['false','no']]:[])],s.values.get(record.id)??'');if(chosen.fieldType==='select')for(const option of chosen.options){const o=literal('option',option);o.value=option;value.append(o);}}
        else{value=el(chosen.fieldType==='text'?'textarea':'input');if(chosen.fieldType==='text'){value.rows=2;value.maxLength=2000;}else{value.type=chosen.fieldType==='number'?'number':'date';if(value.type==='number')value.step='any';}value.name='backfillValue';}
        value.value=s.values.get(record.id)??'';value.dataset.recordId=record.id;value.disabled=locked()||!include.checked;value.required=include.checked;value.setAttribute('data-portal-translate','off');
        const update=()=>{if(live()&&value.isConnected&&!value.disabled)s.values.set(record.id,value.value);};value.addEventListener('input',update);value.addEventListener('change',update);
        include.addEventListener('change',()=>{if(!live()||!include.isConnected||locked())return;if(include.checked)s.selected.add(record.id);else s.selected.delete(record.id);value.disabled=!include.checked;value.required=include.checked;});
        item.append(recordLabel,label('value',value));records.append(item);
      }
      form.append(records);if(s.recordCursor)form.append(button('moreRecords',()=>recordsPage(),locked()));
      const required=el('input');required.type='checkbox';required.name='backfillRequired';required.checked=s.required;required.disabled=locked();required.addEventListener('change',()=>{if(live()&&required.isConnected&&!locked())s.required=required.checked;});form.append(label('required',required),el('p','requiredNote','staff-custom-field-note'));
    }
    const actions=el('div',null,'staff-custom-field-actions'),save=el('button','save','btn primary');save.type='submit';save.disabled=locked()||!chosen;actions.append(save,button('discard',()=>{clearDraft();s.message='';render();},locked()));form.append(actions);
    form.addEventListener('submit',event=>{event.preventDefault();void saveForm();});const saveForm=()=>save.disabled?undefined:saveDraft(form);return form;
  }
  const recordsPage=()=>records(true),saveDraft=form=>save(form);
  let pendingFocus=null;
  function render(){
    if(!container)return;const active=document.activeElement;if(container.contains(active)&&active.dataset.backfillFocus)pendingFocus=active.dataset.backfillFocus;else if(active&&active!==document.body&&!container.contains(active))pendingFocus=null;
    container.replaceChildren();if(!live())return;
    const root=el('section',null,'staff-backfill-admin');root.dataset.backfillAdmin='';root.setAttribute('data-portal-translate','off');root.append(el('h2','title'),el('p','note','staff-custom-field-note'));
    const toolbar=el('div',null,'staff-custom-field-toolbar'),status=select('backfillStatus',[['all','all'],...['draft','pending','applied','rejected','cancelled'].map(k=>[k,k])],s.status);status.disabled=Boolean(s.loading);status.addEventListener('change',()=>{if(!live()||!status.isConnected||s.loading)return;s.status=status.value;s.detail=null;s.detailField=null;void loadList();});toolbar.append(label('all',status),button('refresh',()=>loadList(),Boolean(s.loading)),button('create',start,locked()));root.append(toolbar);
    const recovery=writer.view(),message=recovery.storageError?'storage':({cancelled:'fenced',rejected:'rejectedWrite'}[recovery.message]??recovery.message)||s.message;
    if(message||recovery.marker){const box=el('section',null,'staff-backfill-recovery');box.dataset.backfillRecovery='';const text=el('p',message&&copy[message]?message:'pendingMarker');text.setAttribute('role','status');text.tabIndex=-1;box.append(text);if(recovery.marker)for(const[mode,key]of [['read','read'],['retry','retry'],['fence','fence']]){if(mode==='retry'&&!recovery.canRetry)continue;box.append(button(key,async()=>{if(mode==='retry'&&externalBlocked())return;await writer.recover(mode);focusStatus();},recovery.busy||mode==='retry'&&externalBlocked()));}root.append(box);}
    if(externalBlocked())root.append(el('p','otherPending','staff-custom-field-note'));
    if(s.error){const error=el('p',s.error,'staff-custom-field-error');error.setAttribute('role','alert');root.append(error);if(s.retry)root.append(button('retryRead',()=>s.retry?.(),Boolean(s.loading)));}
    if(s.loading){const loading=el('p','loading');loading.setAttribute('role','status');root.append(loading);}
    if(s.creating&&!recovery.locked)root.append(form());
    if(!s.loading&&s.loaded&&!s.items.length)root.append(el('p','empty'));
    const list=el('div',null,'staff-custom-field-list');for(const row of s.items){const item=el('article',null,'staff-custom-field-item');item.dataset.backfillId=row.id;const info=el('div');info.append(el('strong',row.status),literal('span',' · '+row.itemCount+' · v'+row.version),el('p',row.entityType),literal('small',row.customFieldId));item.append(info,button('open',async()=>{clearDraft();await openDetail(row.id);container?.querySelector('[data-backfill-detail] h3')?.focus();},Boolean(s.loading)));list.append(item);}root.append(list);
    if(s.cursor)root.append(button('more',()=>loadList(true),Boolean(s.loading)));
    if(s.detail){const row=s.detail,detail=el('section',null,'staff-backfill-detail');detail.dataset.backfillDetail='';const heading=el('h3',row.status);heading.tabIndex=-1;detail.append(heading,el('span','field'),literal('strong',s.detailField?.label??row.customFieldId),el('span','fieldVersion'),literal('p',row.fieldVersion),el('span','version'),literal('p',row.version),el('span','count'),literal('p',row.itemCount),el('p','identity','staff-custom-field-note'));if(row.setRequired)detail.append(el('p','required'));
      if(!['draft','pending'].includes(row.status))detail.append(el('p','terminal'));else{const items=el('ol');for(const entry of row.items){const item=el('li');item.append(literal('strong',entry.recordId),el('span','expected'),literal('span',entry.expectedVersion),literal('pre',entry.value));items.append(item);}detail.append(items);}
      const actions=el('div',null,'staff-custom-field-actions');if(row.status==='draft')actions.append(button('submit',()=>transition('submit'),locked()));if(row.status==='pending')actions.append(button('approve',()=>transition('decide','approve'),locked()),button('reject',()=>transition('decide','reject'),locked()));if(['draft','pending'].includes(row.status))actions.append(button('cancel',()=>transition('cancel'),locked()));actions.append(button('close',()=>{s.detail=null;s.detailField=null;render();}));detail.append(actions);root.append(detail);
    }
    container.append(root);if(pendingFocus){const node=[...container.querySelectorAll('[data-backfill-focus]')].find(n=>n.dataset.backfillFocus===pendingFocus&&!n.disabled);if(node){node.focus();pendingFocus=null;}}
  }
  function dispose(){if(disposed)return;disposed=true;epoch++;writer.dispose();s.items=[];s.detail=null;s.detailField=null;clearDraft();container?.replaceChildren();container=null;}
  return Object.freeze({mount(node){if(disposed)return;container=node;render();if(!s.loaded&&!s.loading)void loadList();},blocked:()=>writer.view().locked||s.busy,dispose});
}
