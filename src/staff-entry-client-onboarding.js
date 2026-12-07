import {createStaffClientIntakeController} from './staff-client-intake-controller.js';
import {renderClientIntake,beginClientIntakeRender} from './staff-client-intake-view.js';
import {createStaffClientDirectoryEdit} from './staff-client-directory-edit.js';
import {createClientUpdateRecovery} from './client-update-flow.js';
import {createStaffClientAssetController} from './staff-client-asset-controller.js';
import {renderStaffClientAssetView} from './staff-client-asset-view.js';

export function mountStaffDirectoryCommand({kind,api,parent,propertyId,identity,getContext,current,storage,where,doc,t,el,caps,
  checkScope,onCancel,onSaved,onDenied}){
  where.dataset.staffDirectoryCommand=kind;
  const denied=()=>Object.assign(Error('Client command access changed'),{status:403});
  // Check fresh authority on both sides of every intake/edit request, including a lost-ack lookup.
  const checked=Object.create(api);
  for(const name of ['createClient','updateClient','readClient','readClientCreateAttempt','cancelClientCreateAttempt','readCustomFields',
    'readClientUpdateIntent','cancelClientUpdateIntent']){
    Object.defineProperty(checked,name,{value:async(...args)=>{
      await checkScope();if(!current())throw denied();
      const result=await api[name](...args);
      await checkScope();if(!current())throw denied();
      return result;
    }});
  }
  const focus=(key,value)=>[...where.querySelectorAll('*')].find(n=>n.dataset[key]===value&&!n.disabled)?.focus();
  function action(label,fn,key,container=where,disabled=false){
    const b=el('button',label);b.type='button';b.dataset.clientRelationFocus=key;b.disabled=disabled;
    b.addEventListener('click',()=>{if(current()&&where.contains(b)&&!b.disabled)void fn()});container.append(b);return b;
  }
  if(kind==='create'){
    let first=true;
    const controller=createStaffClientIntakeController({client:checked,identity,current,canWrite:()=>true,onDenied,onCancel,
      onCreated:row=>onSaved(row.id,'properties'),onStateChange:()=>{
        if(!current())return;
        const restore=beginClientIntakeRender(controller);
        where.replaceChildren(renderClientIntake(controller,doc));restore();
        if(first&&!controller.state.busy){first=false;focus('clientIntakeFocus',controller.state.pending?'recover':'displayName');}
      }},{storage});
    void controller.load();return controller;
  }
  if(kind==='edit'){
    const editor=createStaffClientDirectoryEdit({client:checked,item:parent,identity:{...identity,current},current,getContext,
      contactVisible:caps.accessPolicy?.clientContactVisibility==='visible',updateOptions:{getStorage:storage},
      onChange:()=>editor.mount(where),onSaved:()=>onSaved(parent.id,'properties'),onCancel,onDenied},doc);
    editor.mount(where);return editor;
  }
  if(kind==='updateRecovery'){
    const recover=createClientUpdateRecovery({getContext,current,getStorage:storage});
    let confirming=false,pending=false;
    async function resolve(fence=false){
      if(pending||recover.state.marker?.clientId!==parent.id)return;
      pending=true;paint();
      const done=await recover.resolve(checked,fence);
      if(!current())return;
      pending=false;
      if(done){onSaved(parent.id,'properties');return;}
      if(recover.state.error==='denied'){onDenied(denied());return;}
      paint();
    }
    function paint(){
      where.replaceChildren();const note=el('p',pending?t('Consultando el resultado…','Checking the result…'):
        recover.state.state==='legacy'?t('La confirmación histórica requiere la solicitud original.','This historical confirmation requires the original request.'):
        t('La corrección del perfil sigue pendiente de confirmación.','The profile change is still awaiting confirmation.'));
      note.setAttribute('role','status');where.append(note);
      const check=action(t('Consultar confirmación','Check confirmation'),()=>resolve(),'update:check',where,pending);
      if(!pending&&recover.state.state==='unknown'&&caps.capabilities.includes('clients.write')){
        const fence=action(confirming?t('Confirmar bloqueo del envío pendiente','Confirm blocking the pending submission'):
          t('Bloquear envío pendiente','Block pending submission'),()=>{if(confirming)return resolve(true);confirming=true;paint()},'update:fence');
        if(confirming){fence.focus();return;}
      }
      if(!pending)check.focus();
    }
    void resolve();return recover;
  }
  const reader={state:{verified:false,capabilities:caps.capabilities,allowed:[],profile:parent},blocked:()=>false};
  const taskMode=['task','taskRecovery'].includes(kind);
  const taskClient=Object.create(api);
  if(taskMode){
    const source=api.clientTasks();
    Object.defineProperty(taskClient,'clientTasks',{value:()=>Object.fromEntries(['read','assignees','write','intent'].map(name=>[name,async(...args)=>{
      await checkScope();
      const value=await source[name](...args);
      if(!current())throw denied();
      const freshParent=await api.readClient(parent.id);
      if(freshParent.id!==parent.id)throw denied();
      await checkScope();return value;
    }]))});
  }
  const writer=createStaffClientAssetController({client:taskMode?taskClient:api,clientId:parent.id,current,getContext,storage,onDenied,
    onCommitted:async saved=>{onSaved(parent.id,saved.entity==='task'?'tasks':saved.entity==='policy'?'policies':saved.entity==='policyholder'?'policyholders':saved.entity==='mortgage'?'mortgages':'properties',
      ['task','policyholder','mortgage'].includes(saved.entity)?saved.recordId:null,saved.entity==='mortgage'?saved.propertyId:null,saved.entity==='mortgage'?saved.record:null);return true}});
  let lastMode='',confirmFence=false;
  function paint(){
    if(!current())return;
    const s=writer.state,previous=doc.activeElement?.dataset?.clientRelationFocus;
    where.replaceChildren();where.setAttribute('aria-busy',String(s.busy));
    renderStaffClientAssetView({doc,parent:where,writer,reader,el,lang:doc.documentElement.lang,
      button:(label,fn,key,container,disabled)=>{
        if(taskMode&&['asset:fence','asset:retry'].includes(key)){
          if(!caps.capabilities.includes('tasks.write'))return;
          if(key==='asset:fence'){
            if(s.message!=='unknown')return;
            return action(confirmFence?t('Confirmar bloqueo del envío','Confirm blocking submission'):label,()=>{
              if(confirmFence){confirmFence=false;return fn();}
              confirmFence=true;paint();focus('clientRelationFocus','asset:fence');
            },key,container,disabled);
          }
          if(!['unknown','legacy'].includes(s.message))return;
        }
        return action(label,key==='asset:close'?onCancel:fn,key,container,disabled);
      }});
    const mode=s.review?'review':s.form?'form':s.marker?'recovery':'notice';
    if(!s.busy){
      if(lastMode!==mode){
        const first=[...where.querySelectorAll('*')].find(n=>n.dataset.clientRelationFocus?.startsWith('asset:field:'));
        focus('clientRelationFocus',mode==='review'?'asset:confirm':mode==='recovery'?'asset:result':first?.dataset.clientRelationFocus);
      }else if(previous)focus('clientRelationFocus',previous);
      lastMode=mode;
    }
  }
  writer.subscribe(paint);
  if(kind==='assetRecovery'||kind==='taskRecovery')void writer.recover('read');
  else void writer.begin(kind,'create',propertyId);
  return writer;
}
