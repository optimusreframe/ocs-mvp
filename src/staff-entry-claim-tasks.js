import {createInboxTaskActivity,appendInboxTaskActivity} from './inbox-task-activity.js';
import {captureStaffHomeClaimFocus} from './staff-home-claim-focus.js';
import { claimTaskEditor } from './staff-entry-claim-task-edit.js';
import { claimTaskCreation } from './staff-entry-claim-task-create.js';
import { claimTaskWriter } from './staff-entry-claim-tasks-write.js';
import { claimTaskStatusOptions } from './claim-task-transitions.js';
import { projectClaimTaskReadPage,projectBoundTaskReadRecord } from './staff-task-read-reference.js';
import { taskReadAssigneeLabel } from './task-read-reference.js';

const statuses = {
  open: ['Abierta', 'Open'], in_progress: ['En curso', 'In progress'], blocked: ['Bloqueada', 'Blocked'],
  done: ['Completada', 'Completed'], cancelled: ['Cancelada', 'Cancelled'],
};
const priorities = { low: ['Baja', 'Low'], normal: ['Normal', 'Normal'], high: ['Alta', 'High'], urgent: ['Urgente', 'Urgent'] };
const denied = claim => Object.assign(Error('Current permission required.'), { status: 403, claim });

export function mountStaffEntryClaimTasks({ target, client, claimId, clientId, role, current, t, onSessionExpired, onClaimAccessLost, getContext, getStorage, initialTaskId=null, standalone=false, clientWorkspace=false }) {
  const doc = target.ownerDocument;
  const node = (tag, text) => {
    const element = doc.createElement(tag);
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const root = node('section');
  root.dataset.staffClaimTasks = '';
  const heading = node('h3', standalone?(clientId?t('Tarea del cliente','Client task'):t('Tarea de agencia','Agency task')):t('Tareas del expediente', 'Claim tasks'));
  heading.tabIndex = -1;
  const body = node('div');
  root.append(heading, body);
  target.append(root);

  const auth = getContext?.(), agency=auth?.selectedAgency;
  const agencyId=agency?.agencyId, membershipId=agency?.membershipId;
  const sameSession=()=>!getContext || (getContext()===auth && auth?.selectedAgency===agency
    && agency?.agencyId===agencyId && agency?.membershipId===membershipId && agency?.role===role);
  const writer = getContext ? claimTaskWriter({client,claimId,taskClientId:standalone?clientId:null,getContext,getStorage}) : null;
  const editor = claimTaskEditor({client,claimId,taskClientId:standalone?clientId:null,read,node,button,body,t,detail,reviewCommand});
  const creation=getContext ? claimTaskCreation({client,claimId,getContext,getStorage,read,node,button,body,doc,t,page,detail,
    canWrite:()=>permissions.includes('tasks.write')}) : null;
  let initialFocus=null,activity=null;
  let permissions = [];
  let epoch = 0, disposed = false, timer;
  let cursors = [null], pageScope = null;
  function active(ticket) { return !disposed && ticket === epoch && current() && sameSession() && root.isConnected; }
  function dispose() {
    disposed = true;
    initialFocus?.cancel();
    activity?.dispose();writer?.dispose();
    creation?.dispose();
    epoch++;
    clearTimeout(timer);
    cursors = [];
    pageScope = null;
    body.replaceChildren();
    root.remove();
  }
  function button(label, action) {
    const b = node('button', label);
    b.type = 'button';
    const ticket = epoch;
    b.addEventListener('click', () => {
      if (active(ticket) && body.contains(b)) {
        heading.focus();
        action();
      }
    });
    return b;
  }
  async function access(required) {
    const snapshot = await client.readCapabilitiesSnapshot();
    if (snapshot.role !== role || (standalone?(clientId&&!snapshot.capabilities.includes('clients.read')):!snapshot.capabilities.includes('claims.read'))) throw denied(true);
    if (!snapshot.capabilities.includes('tasks.read')) throw denied(false);
    permissions = snapshot.capabilities;
    if (required && (!permissions.includes('tasks.write') || required==='reopen' && !permissions.includes('tasks.reopen'))) throw denied(false);
    return JSON.stringify([role,snapshot.accessPolicyVersion,standalone&&clientId?snapshot.accessPolicy.clientScope:null,snapshot.accessPolicy.claimScope,snapshot.accessPolicy.taskScope,
      permissions.includes('tasks.write'),permissions.includes('tasks.reopen')]);
  }
  async function parent() {
    try {
      if(standalone){
        if(!clientId)return null;
        const customer=await client.readClient(clientId);
        if(customer.id!==clientId)throw denied(true);
        return customer.version;
      }
      const claim = await client.read(claimId, clientId);
      if (claim.id !== claimId || claim.clientId !== clientId) throw denied(true);
      return claim.version;
    } catch (error) {
      if ([403, 404].includes(error.status)) throw denied(true);
      throw error;
    }
  }
  function failed(error) {
    if ([401,403,404].includes(error.status)) writer?.forgetPrivate();
    cursors = [null];
    pageScope = null;
    body.replaceChildren();
    root.setAttribute('aria-busy', 'false');
    if (error.status === 401) { dispose(); onSessionExpired(); return; }
    if (error.claim && onClaimAccessLost) { dispose(); onClaimAccessLost(); return; }
    const unavailable = [403, 404].includes(error.status);
    const label = unavailable ? t('Estas tareas ya no están disponibles.', 'These tasks are no longer available.')
      : [409,412].includes(error.status) ? t('La tarea o el responsable cambió. Vuelve a consultar antes de editar.', 'The task or assignee changed. Check again before editing.')
      : standalone?t('No se pudo verificar la tarea.','The task could not be verified.'):t('No se pudieron verificar las tareas del expediente.', 'The claim tasks could not be verified.');
    const status = node('p', label);
    status.setAttribute('role', 'status');
    body.append(status);
    if (writer?.state().marker) body.append(node('p',t('Hay un comando de tarea pendiente de verificar.','A task command still needs verification.')));
    body.append(button(t('Volver a consultar', 'Retry'), page));
  }

  async function read(fetchValue, render, required=null, expectedParent=null) {
    activity?.dispose();activity=null;
    const ticket = ++epoch;
    if (!active(ticket)) return;
    clearTimeout(timer);
    body.replaceChildren(node('p', t('Consultando tareas…', 'Loading tasks…')));
    root.setAttribute('aria-busy', 'true');
    timer = setTimeout(() => {
      if (!active(ticket)) return;
      epoch++;
      failed(Error('Timed out.'));
    }, 15000);
    try {
      const before = await access(required);
      if (!active(ticket)) return;
      const version = await parent();
      if (!active(ticket)) return;
      if (expectedParent!==null && version!==expectedParent) throw Error('Claim changed.');
      if (pageScope !== null && before !== pageScope) throw Error('Task scope changed.');
      let value;
      const reauthorize = async () => {
        if (!active(ticket) || await parent()!==version || !active(ticket) || await access(required)!==before || !active(ticket)) throw Error('Task scope changed.');
      };
      try { value = await fetchValue(()=>active(ticket),reauthorize); }
      catch (error) {
        if (active(ticket) && [403, 404].includes(error.status)) await parent();
        throw error;
      }
      if (!active(ticket)) return;
      const observed = await parent();
      if (!active(ticket)) return;
      const after = await access(required);
      if (!active(ticket)) return;
      if (before !== after) {
        await parent();
        throw Error('Claim or task visibility changed.');
      }
      if (version !== observed) throw Error('Claim changed.');
      pageScope = after;
      body.replaceChildren();
      render(value,version);
    } catch (error) {
      if(clientWorkspace&&required&&active(ticket)&&error.status!==401){
        try{
          await access(null);if(!active(ticket))return;
          if(!permissions.includes('tasks.write')||required==='reopen'&&!permissions.includes('tasks.reopen')){
            writer?.forgetPrivate();pageScope=null;detail({id:initialTaskId},null,true);return;
          }
        }catch(check){if(active(ticket))failed(check);return;}
      }
      if (active(ticket)) failed(error);
    } finally {
      if (ticket === epoch) {
        clearTimeout(timer);
        root.setAttribute('aria-busy', 'false');
      }
    }
  }
  function page() {
    if(standalone){detail({id:initialTaskId},null,true);return;}
    const cursor = cursors.at(-1);
    void read(async () => {
      const value = projectClaimTaskReadPage(await client.readTasks(claimId, { cursor, limit: 25 }), { claimId });
      if (value.nextCursor && (!value.items.length || cursors.includes(value.nextCursor))) throw Error('Invalid task cursor.');
      return value;
    }, (value,parentVersion) => {
      creation?.list(parentVersion);
      if (!value.items.length) body.append(node('p', t('No hay tareas visibles en este expediente.', 'No visible tasks for this claim.')));
      else {
        const list = node('ul');
        for (const task of value.items) {
          const item = node('li');
          const open = button(task.title, () => detail(task));
          open.dataset.staffClaimTaskOpen = task.id;
          item.append(open, node('span', ' · ' + t(...statuses[task.status])));
          list.append(item);
        }
        body.append(list);
      }
      const navigation = node('div');
      navigation.className = 'actions';
      if (cursors.length > 1) navigation.append(button(t('Página anterior', 'Previous page'), () => { cursors.pop(); page(); }));
      if (value.nextCursor) navigation.append(button(t('Página siguiente', 'Next page'), () => { cursors.push(value.nextCursor); page(); }));
      navigation.append(button(t('Actualizar tareas', 'Refresh tasks'), () => { cursors = [null]; pageScope = null; page(); }));
      body.append(navigation);
    });
  }
  function recovery(item, parentVersion, marker, proof=null) {
    const verify = fence => void read((live,authorize)=>writer.resolve(marker,fence,live,authorize), outcome=>{
      if (outcome.state==='committed' || outcome.state==='cancelled') {
        writer.retire(marker);
        detail(item,outcome.state);
      } else recovery(item,parentVersion,marker,outcome.state);
    },fence?marker.kind:null,parentVersion);
    body.append(node('p',t('Hay una operación pendiente de verificar.','A task operation needs verification.')),
      button(t('Consultar operación original','Check original operation'),()=>verify(false)));
    if (proof==='unknown') {
      body.append(node('p',t('El servidor aún no confirma un resultado.','The server has not confirmed an outcome yet.')));
      if (permissions.includes('tasks.write') && (marker.kind!=='reopen' || permissions.includes('tasks.reopen'))) body.append(button(t('Revisar cancelación del intento','Review cancellation of this attempt'),()=>{
        body.replaceChildren(node('p',t('Impedir que esta operación pendiente se ejecute en el futuro.','Prevent this pending operation from executing in the future.')),
          button(t('Confirmar cancelación del intento','Confirm cancellation of this attempt'),()=>verify(true)),
          button(t('Volver a la tarea','Back to task'),()=>detail(item)));
      }));
    }
    const original = writer.sameOriginal(marker);
    if (original && ['unknown','legacy'].includes(proof) && item.version===marker.version && permissions.includes('tasks.write')
      && (marker.kind!=='reopen' || permissions.includes('tasks.reopen'))) {
      body.append(button(t('Revisar reintento exacto','Review exact retry'),()=>reviewCommand(original.item,parentVersion,original.fields,marker,original.assignment)));
    }
    if(!standalone)body.append(button(t('Volver a las tareas','Back to tasks'),page));
  }
  function reviewCommand(item,parentVersion,fields,marker=null,assignment=null) {
    const reopen = Object.hasOwn(fields,'reason');
    body.replaceChildren(node('h4',item.title),node('p',t('Versión','Version')+' '+item.version));
    if (reopen || Object.hasOwn(fields,'status')) {
      body.append(node('p',t('Estado revisado','Reviewed status')+' · '+t(...statuses[item.status])+' → '+t(...statuses[reopen?'open':fields.status])));
      if (reopen) body.append(node('p',fields.reason));
    } else body.append(editor.summary(item,fields,assignment));
    const confirm=button(t('Confirmar cambio de tarea','Confirm task change'),()=>{
      const kind = reopen?'reopen':'update';
      void read(async (live,authorize)=>{
        const pending = await writer.send(item,fields,kind,live,authorize,marker,assignment);
        return {pending,proof:await writer.resolve(pending,false,live)};
      },({pending,proof})=>{
        if (proof.state==='committed') { writer.retire(pending); detail(item,'committed',standalone); }
        else recovery(item,parentVersion,pending,proof.state);
      },kind,parentVersion);
    });
    confirm.dataset.staffTaskChangeConfirm='';
    body.append(confirm,button(t('Descartar esta revisión','Discard review'),()=>detail(item)));
    if(standalone)confirm.focus();
  }
  function writeControls(item,parentVersion) {
    if (!writer) return;
    const {marker,error} = writer.state();
    if (error || marker || !writer.available()) {
      if (!error && marker?.taskId===item.id && marker.kind!=='checklist-update') recovery(item,parentVersion,marker);
      else body.append(node('p',t('Hay otra operación de tareas pendiente o no se pudo verificar el almacenamiento.','Another task operation is pending or storage could not be verified.')));
      return;
    }
    if (!permissions.includes('tasks.write')) return;
    if(standalone&&!clientWorkspace){
      if(claimTaskStatusOptions(item.status).includes('done')&&item.status!=='done'){
        const done=button(t('Completar tarea','Complete task'),()=>void read(async()=>{
          const fresh=projectBoundTaskReadRecord(await client.readTask(item.id),null,clientId);
          if(fresh.id!==item.id||fresh.version!==item.version||fresh.status!==item.status)throw Object.assign(Error('Task changed'),{status:409});
          return fresh;
        },(fresh,version)=>reviewCommand(fresh,version,{status:'done'}),'update',parentVersion));
        done.dataset.staffTaskTransition='done';body.append(done);
      }
      return;
    }
    const edit=button(t('Editar tarea','Edit task'),()=>editor.form(item,parentVersion));
    edit.dataset.staffTaskEdit='';
    body.append(edit);
    for (const status of claimTaskStatusOptions(item.status).slice(1)) {
      const b=button(t('Cambiar a','Change to')+' '+t(...statuses[status]),()=>reviewCommand(item,parentVersion,{status}));
      b.dataset.staffTaskTransition=status;
      body.append(b);
    }
    if (item.status==='done' && permissions.includes('tasks.reopen')) {
      const label=node('label',t('Motivo de reapertura','Reason for reopening')),reason=node('textarea');
      reason.name='reason';reason.maxLength=500; label.append(reason);
      const b=button(t('Revisar reapertura','Review reopening'),()=>{
        const value=reason.value.trim();
        if (value && value.length<=500) reviewCommand(item,parentVersion,{reason:value});
        else { reason.setAttribute('aria-invalid','true'); reason.focus(); }
      });
      b.dataset.staffTaskReopen='';body.append(label,b);
    }
  }
  function detail(selected,outcome=null,fromHome=false) {
    const focus=fromHome?captureStaffHomeClaimFocus(doc,{selector:'h4'}):null;
    if(focus)initialFocus=focus;
    void read(async live => {
      const fresh = await client.readTask(selected.id);
      if (fresh.id !== selected.id) throw Error('Task reference changed.');
      if(standalone){
        const task=projectBoundTaskReadRecord(fresh,null,clientId);
        if(!clientWorkspace)return task;
        if(!live())throw denied(false);
        const verified=projectBoundTaskReadRecord(await client.readTask(selected.id),null,clientId);
        if(verified.id!==task.id||verified.version!==task.version)throw Object.assign(Error(),{status:409});
        return verified;
      }
      const page = projectClaimTaskReadPage({ items: [fresh], nextCursor: null }, { claimId, known: fromHome?[]:[selected] });
      return page.items[0];
    }, (item,parentVersion) => {
      const title = node('h4', item.title);
      if(standalone)title.dataset.staffHomeTaskDetail=item.id;
      else title.dataset.staffClaimTaskDetail=item.id;
      const list = node('dl');
      const language = t('es', 'en');
      const fields = [
        [t('Estado', 'Status'), t(...statuses[item.status])],
        [t('Prioridad', 'Priority'), t(...priorities[item.priority])],
        [t('Responsable', 'Assignee'), taskReadAssigneeLabel(item, language)],
        [t('Vencimiento', 'Due'), item.dueAt ? new Date(item.dueAt).toLocaleString(language) : t('Sin fecha', 'No due date')],
      ];
      if(clientWorkspace)fields.push([t('Versión','Version'),String(item.version)]);
      for (const [label, value] of fields) list.append(node('dt', label), node('dd', value));
      body.append(title,list);
      if(focus)focus.finish(()=>current()&&!disposed,body);
      if (outcome) body.append(node('p',outcome==='created'?t('Tarea creada.','Task created.'):outcome==='committed'?t('Cambio confirmado.','Change confirmed.'):t('Intento cancelado.','Attempt cancelled.')));
      writeControls(item,parentVersion);
      if(clientWorkspace&&permissions.includes('activity.read')){
        const target=node('div'),ticket=epoch;
        const paint=()=>{if(active(ticket)&&target.isConnected){target.replaceChildren();appendInboxTaskActivity({doc,parent:target,reader:activity});}};
        body.append(target);
        const api=Object.create(client);
        Object.defineProperty(api,'readTaskActivity',{value:async(id,opts)=>{
          const page=await client.readTaskActivity(id,opts);
          if(!active(ticket))throw denied(true);
          const caps=await client.readCapabilitiesSnapshot();
          if(caps.role!==role||!['clients.read','tasks.read','activity.read'].every(k=>caps.capabilities.includes(k)))throw denied(false);
          if(await parent()!==parentVersion)throw denied(true);
          const bound=projectBoundTaskReadRecord(await client.readTask(id),null,clientId);
          if(bound.id!==item.id)throw denied(true);return page;
        }});
        activity=createInboxTaskActivity({client:api,taskId:item.id,getContext,current:()=>active(ticket)&&target.isConnected,onChange:paint,
          onTaskDenied:e=>{if(active(ticket))failed(e);}});paint();
      }
      if (!standalone&&(!writer || writer.state().marker?.taskId!==item.id || writer.state().marker?.kind==='checklist-update')) body.append(button(t('Volver a las tareas', 'Back to tasks'), page));
    }).finally(()=>focus?.cancel());
  }
  if(initialTaskId)detail({id:initialTaskId},null,true);else page();
  return { dispose };
}
