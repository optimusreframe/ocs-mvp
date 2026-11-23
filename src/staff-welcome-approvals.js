import {createStaffApprovalDocumentSourceEditor,isStaffDocumentProposal,documentSourceCapabilities} from './staff-approval-document-source-editor.js';
import {createStaffSignatureSourceEditor,signatureDraftCapabilities} from './staff-signature-source-editor.js';
import {renderStaffApprovalSignature,signatureReadCapabilities,canPrepareStaffSignature} from './staff-approval-signature-panel.js';
import {createStaffApprovalReviewWriter} from './staff-approval-review-writer.js';
import {approvalSourceMutationAllowed,approvalSourceLabel,mergeApprovalTaskAssigneePage} from './approval-task-source.js';
import {bindStaffInterfaceLanguageLabel as bind} from './staff-interface-language-control.js';
const STATUSES = Object.freeze([['', 'Todas'], ['draft', 'Borrador'], ['pending', 'Pendiente'], ['approved', 'Aprobada'], ['rejected', 'Rechazada'], ['cancelled', 'Cancelada']]);
const TYPES = Object.freeze([['', 'Todos los tipos'], ['email_draft', 'Borrador de email'], ['email_classification', 'Clasificación de email'], ['client_claim_intake', 'Alta de cliente/claim'], ['sms_draft', 'Borrador de SMS'], ['call_note', 'Nota de llamada'], ['document_generation', 'Generación de documento'], ['portal_update', 'Actualización de portal'], ['ai_proposal', 'Propuesta de IA'], ['payment_proposal', 'Propuesta de pago'], ['signature_packet', 'Paquete de firma'], ['workflow_change', 'Cambio de flujo']]);
const LOSS_TYPES = Object.freeze([['water', 'Agua'], ['mold', 'Moho'], ['wind', 'Viento'], ['hurricane', 'Huracán'], ['fire', 'Incendio'], ['other', 'Otro']]);
const MORTGAGE_LOAN_STATES = Object.freeze([['active', 'Activa'], ['paid_off', 'Pagada'], ['unknown', 'Desconocido']]);
const MORTGAGE_ESCROW_STATES = Object.freeze([['escrowed', 'En escrow'], ['not_escrowed', 'Sin escrow'], ['unknown', 'Desconocido']]);
const PREVIEW_FIELDS = Object.freeze({
  email_draft: [['subject', 'Subject · EN', 'text', 200, true], ['content', 'Content · EN', 'textarea', 4000, true], ['subjectEs', 'Subject · ES', 'text', 200, true], ['contentEs', 'Content · ES', 'textarea', 4000, true]],
  email_classification: [['subject', 'Asunto', 'text', 200, false], ['details', 'Detalles', 'textarea', 2000, false]],
  client_claim_intake: [['candidateDisplayName', 'Nombre del cliente', 'text', 200, true], ['candidateAddressLine1', 'Dirección', 'text', 200, true], ['candidateCity', 'Ciudad', 'text', 100, true], ['candidateRegion', 'Estado (código de 2 letras)', 'text', 2, true], ['candidatePostalCode', 'Código postal', 'text', 16, true], ['candidateLossType', 'Tipo de pérdida', 'select:loss', 20, true], ['candidateLossDate', 'Fecha de pérdida', 'date', 10, true], ['mortgageLenderName', 'Prestamista hipotecario', 'text', 160, false], ['mortgageLoanStatus', 'Estado del préstamo', 'select:loan', 20, false], ['mortgageEscrowStatus', 'Estado de escrow', 'select:escrow', 20, false], ['mortgageLastVerifiedOn', 'Hipoteca verificada el', 'date', 10, false]],
  sms_draft: [['content', 'Contenido del SMS', 'textarea', 4000, true]],
  call_note: [['content', 'Nota de llamada', 'textarea', 4000, true]],
  document_generation: [['documentLabel', 'Nombre del documento', 'text', 200, false], ['details', 'Detalles', 'textarea', 2000, false]],
  portal_update: [['ctaLabel', 'Etiqueta del portal', 'text', 40, false], ['details', 'Detalles', 'textarea', 2000, false]],
  ai_proposal: [['modelLabel', 'Etiqueta del modelo', 'text', 100, false], ['details', 'Detalles', 'textarea', 2000, false]],
  payment_proposal: [['details', 'Detalles', 'textarea', 2000, false]],
  signature_packet: [['documentLabel', 'Nombre del paquete', 'text', 200, false], ['details', 'Detalles', 'textarea', 2000, false]],
  workflow_change: [['details', 'Detalles', 'textarea', 2000, false]],
});

export function createStaffWelcomeApprovals({ client, onAuthError = () => {}, initialQuery = '', initialStatus = '', initialActionType = '', initialApprovalId = '', getContext = () => null, isActive = () => false } = {}) {
  if (!client || typeof client.listApprovals !== 'function') throw new TypeError('A staff approval client is required.');
  const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};let disposed=false,denied=false,readEpoch=0;
  const current=()=>{try{return !disposed&&!denied&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&Object.entries(identity).every(([k,v])=>agency[k]===v)&&isActive()===true;}catch{return false;}};
  let documentSourceEditor=null,documentSourceIdentity='';
  function clearDocumentSource(){documentSourceEditor?.dispose();documentSourceEditor=null;documentSourceIdentity='';}
  let signatureSourceEditor=null,signatureSourceIdentity='';
  let signaturePacket=null,signatureBusy=false,signatureError=false,signatureConfirm='',signatureEpoch=0;
  function clearSignature(){clearDocumentSource();signatureSourceEditor?.dispose();signatureSourceEditor=null;signatureSourceIdentity='';signatureEpoch++;signaturePacket=null;signatureBusy=false;signatureError=false;signatureConfirm='';}
  let selectedId=initialApprovalId,assignees=[],assigneeCursor=null,assigneeIdentity='',applyDraft=null;const assigneeCursors=new Set();
  let root = null; let capabilities = new Set(); let items = []; let selected = null;
  let query = String(initialQuery).slice(0, 100); let status = STATUSES.some(([value]) => value === initialStatus) ? initialStatus : ''; let actionType = TYPES.some(([value]) => value === initialActionType) ? initialActionType : ''; let loading = false; let busy = false; let cancelConfirmId = '';
  let error = ''; let message = ''; let initialized = false; let cursorHistory = [null]; let nextCursor = null;
  const node = (tag, text, className = '') => { const item = document.createElement(tag); if (text !== undefined) item.textContent = text; if (className) item.className = className; return item; };
  const action = (parent, text, handler, { disabled = false, primary = false } = {}) => { const button = node('button', text, `btn sm${primary ? ' primary' : ''}`); button.type = 'button'; button.disabled = disabled||loading||writer.view().busy; button.addEventListener('click', event=>{if(current()&&button.isConnected&&!button.disabled)handler(event)}); parent.append(button); return button; };
  const messageBox = (text, role = 'status') => { if (!text) return null; const element = node('p', text, 'ocs-staff-auth-note'); element.setAttribute('role', role); return element; };
  const typeEnglish={email_draft:'Email draft',email_classification:'Email classification',client_claim_intake:'Client/claim intake',sms_draft:'SMS draft',call_note:'Call note',document_generation:'Document generation',portal_update:'Portal update',ai_proposal:'AI proposal',payment_proposal:'Payment proposal',signature_packet:'Signature packet',workflow_change:'Workflow change'};
  const typeName = (type,english=false) => english?(typeEnglish[type]||'Proposal'):TYPES.find(([value]) => value === type)?.[1] || 'Propuesta';
  const statusName=(value,english=false)=>english?({draft:'Draft',pending:'Pending review',approved:'Approved',rejected:'Rejected',cancelled:'Cancelled'}[value]||value):STATUSES.find(([key])=>key===value)?.[1]||value;

  function clearPrivate(){clearSignature();items=[];selected=null;capabilities=new Set();assignees=[];assigneeCursor=null;assigneeIdentity='';applyDraft=null;cancelConfirmId='';}
  function deny(cause){if(disposed||denied)return;denied=true;readEpoch++;clearPrivate();loading=false;busy=false;writer.dispose();render();void onAuthError(cause);}
  const writer=createStaffApprovalReviewWriter({client,getContext,current,onChange:()=>{busy=writer.view().busy;render();},onDenied:deny,onRead:row=>{clearSignature();selected=row;selectedId=row.id;assigneeIdentity='';render();},onCommitted:async(row,result)=>{selected=row;selectedId=row.id;assigneeIdentity='';await load();const packet=result?.signaturePacket;if(packet&&current()&&selected?.id===packet.approvalId&&selected.appliedSignaturePacketId===packet.id&&signatureReadCapabilities.every(k=>capabilities.has(k))){signaturePacket=packet;render();}}});
  async function permission(sequence){if(!current()||sequence!==readEpoch)return false;const caps=await client.readCapabilitiesSnapshot();if(!current()||sequence!==readEpoch)return false;if(caps.role!==identity.role||!caps.capabilities.includes('approvals.read'))throw Object.assign(Error('Approval access changed.'),{status:403});capabilities=new Set(caps.capabilities);if(!signatureReadCapabilities.every(k=>capabilities.has(k))){clearSignature();const redact=row=>{if(row?.actionType!=='signature_packet')return row;const preview={...row.preview};for(const key of ['documentId','documentVersion','documentSha256','documentLabel','signers'])delete preview[key];return Object.freeze({...row,preview:Object.freeze(preview)});};items=items.map(redact);selected=redact(selected);}return writer.observeCapabilities(caps,selected)&&current();}
  async function load(){
    if(!current()||loading)return;clearSignature();const sequence=++readEpoch;loading=true;error='';render();
    try{if(!await permission(sequence))return;const page=await client.listApprovals({ status, actionType, q: query, cursor: cursorHistory.at(-1) });if(!await permission(sequence))return;items=page.items;nextCursor=page.nextCursor;const target=selected?.id||selectedId||writer.view().marker?.approvalId;if(target){const row=await client.approvalReview().get(target);if(!await permission(sequence))return;selected=row;selectedId=target;}}
    catch(cause){if(current()&&sequence===readEpoch){if([401,403].includes(cause.status))deny(cause);else{selected=null;error='No se pudo verificar la cola o la propuesta actual. Reintenta la lectura.';}}}
    finally{if(current()&&sequence===readEpoch){loading=false;render();}}
  }
  async function openApproval(id){if(!current()||loading||busy)return;selectedId=id;selected=null;assigneeIdentity='';applyDraft=null;await load();root?.querySelector('.ocs-staff-approval-detail h2')?.focus();}
  async function refreshSelected(){if(!current()||busy||loading)return;await load();}
  async function mutate(kind,fields={}){if(!current()||!selected||loading||signatureBusy||writer.view().locked)return;clearSignature();const pending=writer.submit(kind,selected,fields);applyDraft=null;cancelConfirmId='';render();await pending;root?.querySelector('[data-approval-write-recovery] [role=status]')?.focus();}
  async function loadAssignees(append=false){if(!current()||busy||loading||!selected||!approvalSourceMutationAllowed(selected))return;const target=selected,sequence=++readEpoch,cursor=append?assigneeCursor:null;loading=true;error='';if(!append){assignees=[];assigneeCursor=null;assigneeCursors.clear();}render();try{if(!await permission(sequence))return;const page=await client.readTaskAssignees({claimId:target.claimId,clientId:target.taskSource?.clientId??null},{cursor});if(!await permission(sequence)||selected?.id!==target.id||selected.version!==target.version)return;if(page.nextCursor&&(page.nextCursor===cursor||assigneeCursors.has(page.nextCursor)))throw Error('Assignee cursor did not advance.');const boundPage={...page,claimId:target.claimId??null,clientId:target.taskSource?.clientId??null};const merged=mergeApprovalTaskAssigneePage(assignees,boundPage,target,cursor);if(cursor)assigneeCursors.add(cursor);assignees=merged.items;assigneeCursor=merged.nextCursor;assigneeIdentity=target.id+':'+target.version;}catch(cause){if(current()&&sequence===readEpoch){if([401,403].includes(cause.status))deny(cause);else error='No se pudieron verificar responsables elegibles. Reintenta la lectura.';}}finally{if(current()&&sequence===readEpoch){loading=false;render();}}}
  function localNode(tag,es,en){const value=node(tag);bind(value,{es,en},document);return value;}
  function localAction(parent,es,en,handler,options={}){const value=action(parent,'',handler,options);bind(value,{es,en},document);return value;}
  function renderRecovery(){const state=writer.view();if(!state.marker&&!state.message&&!state.storageError&&!state.busy)return;const panel=node('section',undefined,'ocs-staff-approval-confirm');panel.dataset.approvalWriteRecovery='';const messages={pending:['Hay un comando pendiente de comprobar.','A command is pending verification.'],uncertain:['Resultado sin confirmar. Lee el estado actual antes de reintentar el comando original.','Outcome unconfirmed. Read the current state before retrying the original command.'],rejected:['Comando rechazado. Consulta el estado actual; no se iniciará otro comando mientras conserve este marcador.','Command rejected. Read the current state; another command cannot start while this marker remains.'],storage:['No se pudo verificar el marcador. Las escrituras están bloqueadas.','The marker could not be verified. Writes are blocked.'],changed:['La propuesta o su fuente cambió. Actualiza su versión antes de preparar otro comando.','The proposal or its source changed. Refresh its version before preparing another command.'],invalid:['Revisa los campos y la elegibilidad del comando.','Review the fields and command eligibility.'],saved:['Comando confirmado. Revisa el estado actual; no se ejecutaron acciones externas.','Command confirmed. Review the current state; no external actions were executed.'],savedRefresh:['Comando confirmado; vuelve a consultar el estado actual.','Command confirmed; read the current state again.'],current:['Estado actual leído. Esta lectura no confirma el nonce original; el marcador sigue pendiente.','Current state read. This does not confirm the original nonce; the marker remains pending.'],forgotten:['Marcador local retirado. No se canceló la operación ni se demuestra ausencia de efecto.','Local marker removed. This did not cancel the operation or prove no effect.'],busy:['Verificando comando…','Checking command…']};const key=state.storageError?'storage':state.busy?'busy':state.message||'pending',pair=messages[key]??messages.uncertain,statusNode=localNode('p',...pair);statusNode.setAttribute('role','status');statusNode.tabIndex=-1;panel.append(statusNode);if(state.marker){panel.append(node('p',state.marker.kind+' · '+state.marker.approvalId+' · v'+state.marker.version));localAction(panel,'Leer estado del comando','Read command state',()=>void writer.recover('read'));if(state.canRetry)localAction(panel,'Reintentar comando original','Retry original command',()=>void writer.recover('retry'));localAction(panel,'Olvidar marcador local','Forget local marker',()=>{const es=document.documentElement.lang!=='en';if(globalThis.confirm?.(es?'Olvidar sólo retira el marcador local. No cancela una petición enviada ni demuestra ausencia de efecto. Revisa el estado antes de otro comando. ¿Olvidar?':'Forgetting only removes the local marker. It neither cancels a sent request nor proves no effect. Review the state before another command. Forget?'))writer.forget();});}root.append(panel);}
  async function readSignaturePacket(){
    if(!current()||loading||busy||signatureBusy||!selected?.appliedSignaturePacketId)return;
    const target=selected,sequence=readEpoch,token=++signatureEpoch;signaturePacket=null;signatureConfirm='';signatureError=false;signatureBusy=true;render();
    const own=()=>current()&&token===signatureEpoch&&sequence===readEpoch&&selected?.id===target.id&&selected.version===target.version&&selected.appliedSignaturePacketId===target.appliedSignaturePacketId;
    try{if(!await permission(sequence)||!own()||!signatureReadCapabilities.every(k=>capabilities.has(k)))return;
      const packet=await client.signaturePackets().get(target.appliedSignaturePacketId,{approvalId:target.id,claimId:target.claimId});
      if(!await permission(sequence)||!own()||!signatureReadCapabilities.every(k=>capabilities.has(k)))return;signaturePacket=packet;
    }catch(cause){if(own()){if([401,403].includes(cause.status))deny(cause);else signatureError=true;}}
    finally{if(own()){signatureBusy=false;render();}}
  }
  function renderSignatureSource(detail){
    const target=selected,identity=target?target.id+':'+target.version:'';
    if(!target||target.actionType!=='signature_packet'||target.status!=='draft'||!target.claimId||!approvalSourceMutationAllowed(target)||!signatureDraftCapabilities.every(k=>capabilities.has(k))||writer.view().locked||loading||busy){signatureSourceEditor?.dispose();signatureSourceEditor=null;signatureSourceIdentity='';return;}
    if(!signatureSourceEditor||signatureSourceIdentity!==identity){signatureSourceEditor?.dispose();signatureSourceIdentity=identity;signatureSourceEditor=createStaffSignatureSourceEditor({client,previous:target,getContext,current:()=>current()&&selected?.id===target.id&&selected?.version===target.version,blocked:()=>writer.view().locked||loading||busy,onSave:fields=>void mutate('update',fields),onDenied:deny,document});}
    detail.append(signatureSourceEditor.element);
  }
  function renderSignature(detail){
    const target=selected,identity=target?target.id+':'+target.version:'';
    const panel=renderStaffApprovalSignature({document,selected:target,capabilities,current,locked:writer.view().locked||loading,busy:busy||signatureBusy,packet:signaturePacket,error:signatureError,confirming:signatureConfirm===identity,onRead:()=>void readSignaturePacket(),onPrepare:()=>{if(canPrepareStaffSignature(selected,capabilities)&&selected===target&&!writer.view().locked){signatureConfirm=identity;render();root?.querySelector('[data-approval-signature] h4')?.focus();}},onCancel:()=>{signatureConfirm='';render();},onConfirm:()=>{if(signatureConfirm===identity&&selected===target&&canPrepareStaffSignature(selected,capabilities)&&!writer.view().locked)void mutate('prepareSignature');}});
    if(panel)detail.append(panel);
  }
  function renderDocumentSource(detail){
    const target=selected,identity=target?target.id+':'+target.version:'';
    if(!target||!isStaffDocumentProposal(target)||!['draft','pending','approved'].includes(target.status)||!target.claimId||!approvalSourceMutationAllowed(target)||!documentSourceCapabilities.every(k=>capabilities.has(k))||writer.view().locked||loading||busy){clearDocumentSource();return;}
    if(!documentSourceEditor||documentSourceIdentity!==identity){clearDocumentSource();documentSourceIdentity=identity;documentSourceEditor=createStaffApprovalDocumentSourceEditor({client,previous:target,getContext,current:()=>current()&&selected?.id===target.id&&selected.version===target.version,blocked:()=>writer.view().locked||loading||busy,onSave:fields=>void mutate('update',fields),onDenied:deny,document});}
    detail.append(documentSourceEditor.element);
  }
  function renderDocumentApplication(detail){
    const target=selected;if(!target||!isStaffDocumentProposal(target)||target.status!=='approved')return;
    const panel=node('section',undefined,'ocs-staff-approval-form');panel.dataset.approvalDocumentApplication='';
    panel.append(localNode('h3','Documento aprobado','Approved document'));
    if(target.appliedDocumentId){const result=node('p',target.appliedDocumentId);result.dataset.portalTranslate='off';panel.append(localNode('p','Documento vinculado. Consulta su estado actual en Documentos del claim. La aprobación no acredita escaneo ni publicación.','Document linked. Read its current status in claim Documents. Approval does not prove scanning or publication.'),result);detail.append(panel);return;}
    if(!target.claimId||!target.preview.documentTemplateDraftId||!Number.isSafeInteger(target.preview.documentTemplateVersion)||!approvalSourceMutationAllowed(target)||!['approvals.read','approvals.write','approvals.decide','claims.read','documents.write','documents.templates.manage'].every(k=>capabilities.has(k)))return;
    panel.dataset.approvalDocumentApplication='';const source=node('p',target.preview.documentTemplateName+' · v'+target.preview.documentTemplateVersion);source.dataset.portalTranslate='off';panel.append(source,localNode('p','Genera un PDF interno vinculado al claim, en cuarentena privada y pendiente de escaneo. La plantilla y los permisos se verificarán de nuevo.','Generate an internal PDF linked to the claim, in private quarantine pending scanning. The template and permissions will be checked again.'));
    localAction(panel,'Generar documento aprobado','Generate approved document',()=>{if(selected!==target||writer.view().locked||busy||loading)return;const english=document.documentElement.lang==='en';if(globalThis.confirm?.(english?'Generate this approved document in private quarantine?':'¿Generar este documento aprobado en cuarentena privada?'))void mutate('applyDocument');},{disabled:busy||loading||writer.view().locked,primary:true});
    detail.append(panel);
  }
  function renderTaskApplication(detail){if(!selected||selected.status!=='approved'||selected.actionType!=='ai_proposal'||selected.preview.actionScope!=='internalTask'||selected.appliedTaskId||!approvalSourceMutationAllowed(selected)||!selected.claimId&&!selected.taskSource||!['approvals.read','approvals.write','approvals.decide','tasks.write'].every(k=>capabilities.has(k)))return;
    const id=selected.id+':'+selected.version;if(!applyDraft||applyDraft.identity!==id)applyDraft={identity:id,assigneeMembershipId:'',priority:['low','normal','high','urgent'].includes(selected.preview.taskPriority)?selected.preview.taskPriority:'normal',dueAt:'',checklistRequired:false};const form=node('form',undefined,'ocs-staff-approval-form');form.dataset.approvalTaskApplication='';form.append(localNode('h3','Aplicar tarea interna aprobada','Apply approved internal task'),localNode('p','La aplicación es un paso separado y explícito. Crea una tarea en OCS; no ejecuta proveedores externos.','Application is a separate explicit step. It creates a task in OCS without executing external providers.'));
    localAction(form,'Consultar responsables elegibles','Read eligible assignees',()=>void loadAssignees());const label=localNode('label','Responsable elegible','Eligible assignee'),select=node('select');select.name='approvalTaskAssignee';select.required=true;const empty=localNode('option','Selecciona responsable','Select assignee');empty.value='';select.append(empty);for(const person of assignees){const option=node('option',person.displayLabel+' · '+person.role);option.dataset.portalTranslate='off';option.value=person.membershipId;select.append(option);}select.value=applyDraft.assigneeMembershipId;select.addEventListener('change',()=>{if(current()&&select.isConnected&&!select.disabled)applyDraft.assigneeMembershipId=select.value});label.append(select);form.append(label);if(assigneeCursor)localAction(form,'Más responsables elegibles','More eligible assignees',()=>void loadAssignees(true));
    const priorityLabel=localNode('label','Prioridad de tarea','Task priority'),priority=node('select');priority.name='approvalTaskPriority';for(const value of ['low','normal','high','urgent']){const option=node('option',value);option.value=value;priority.append(option);}priority.value=applyDraft.priority;priority.addEventListener('change',()=>{if(current()&&priority.isConnected&&!priority.disabled)applyDraft.priority=priority.value});priorityLabel.append(priority);form.append(priorityLabel);
    const dueLabel=localNode('label','Vencimiento opcional · hora local','Optional due date · local time'),due=node('input');due.type='datetime-local';due.name='approvalTaskDueAt';due.value=applyDraft.dueAt;due.addEventListener('input',()=>{if(current()&&due.isConnected&&!due.disabled)applyDraft.dueAt=due.value});dueLabel.append(due);form.append(dueLabel);const checklistLabel=localNode('label','Exigir checklist antes de completar','Require checklist before completion'),checklist=node('input');checklist.type='checkbox';checklist.checked=applyDraft.checklistRequired;checklist.name='approvalTaskChecklist';checklist.addEventListener('change',()=>{if(current()&&checklist.isConnected&&!checklist.disabled)applyDraft.checklistRequired=checklist.checked});checklistLabel.append(checklist);form.append(checklistLabel);const submit=localNode('button','Aplicar y crear tarea en OCS','Apply and create task in OCS');submit.className='btn primary';submit.type='submit';submit.disabled=busy||loading||writer.view().locked||assigneeIdentity!==id;form.append(submit);form.addEventListener('submit',event=>{event.preventDefault();if(!current()||!form.isConnected||submit.disabled||!form.reportValidity()||!assignees.some(v=>v.membershipId===applyDraft.assigneeMembershipId))return;const es=document.documentElement.lang!=='en';if(!globalThis.confirm?.(es?'¿Crear esta tarea interna desde la aprobación? La aprobación y la fuente se verificarán de nuevo.':'Create this internal task from the approval? The approval and source will be verified again.'))return;const fields={assigneeMembershipId:applyDraft.assigneeMembershipId,priority:applyDraft.priority,dueAt:applyDraft.dueAt?new Date(applyDraft.dueAt).toISOString():null,checklistRequired:applyDraft.checklistRequired};void mutate('applyTask',fields);});detail.append(form);
  }
  function render() {
    if (!root||disposed) return;
    root.replaceChildren();if(!current()){if(denied){const note=node('p');note.setAttribute('role','alert');bind(note,{es:'El acceso a las propuestas cambió. Se retiraron los datos privados.',en:'Proposal access changed. Private data was removed.'},document);root.append(note);}return;}
    root.append(messageBox('Cola interna de propuestas: revisar, editar borradores y registrar decisiones modifica solo datos OCS. Aprobar no envía emails/SMS, no firma, no paga, no llama ni ejecuta integraciones.'));
    renderRecovery();
    const toolbar = node('form', undefined, 'ocs-staff-approval-toolbar');
    const searchLabel = node('label', 'Buscar propuestas'); const search = node('input'); search.type = 'search'; search.value = query; search.maxLength = 100; search.setAttribute('aria-label', 'Buscar propuestas'); searchLabel.append(search);
    const statusLabel = node('label', 'Estado'); const statusSelect = node('select'); statusSelect.setAttribute('aria-label', 'Filtrar por estado');
    for (const [value, label] of STATUSES) { const option = node('option', label); option.value = value; option.selected = value === status; statusSelect.append(option); } statusLabel.append(statusSelect);
    const typeLabel = node('label', 'Tipo'); const typeSelect = node('select'); typeSelect.setAttribute('aria-label', 'Filtrar por tipo');
    for (const [value, label] of TYPES) { const option = node('option', label); option.value = value; option.selected = value === actionType; typeSelect.append(option); } typeLabel.append(typeSelect);
    const apply = node('button', 'Aplicar filtros', 'btn sm'); apply.type = 'submit'; toolbar.append(searchLabel, statusLabel, typeLabel, apply);
    toolbar.addEventListener('submit', event => { event.preventDefault();if(!current()||loading||busy||!toolbar.isConnected)return; query = search.value.trim().slice(0, 100); status = statusSelect.value; actionType = typeSelect.value; selected = null;selectedId='';applyDraft=null;assigneeIdentity=''; cursorHistory = [null]; void load(); }); root.append(toolbar);
    if (message) root.append(messageBox(message));
    if (error) { const alert = messageBox(error, 'alert'); alert.dataset.authError = ''; root.append(alert); action(root, 'Reintentar', () => void load()); }
    if (loading) { const loadingStatus = messageBox('Cargando propuestas de esta agencia…'); loadingStatus.setAttribute('aria-busy', 'true'); root.append(loadingStatus); return; }
    const layout = node('div', undefined, 'ocs-staff-approval-layout');
    const list = node('section', undefined, 'ocs-staff-approval-list'); list.append(localNode('h2', `Propuestas (${items.length})`,`Proposals (${items.length})`));
    if (!items.length) list.append(node('p', status || actionType || query ? 'No hay propuestas que coincidan con los filtros.' : 'No hay propuestas visibles en esta agencia.'));
    for (const item of items) {
      const row = node('article', undefined, 'ocs-staff-approval-item');row.dataset.approvalId=item.id;
      const heading = node('h3', item.title); heading.dataset.portalTranslate = 'off';
      const summary = node('p', item.summary || 'Sin resumen'); if (item.summary) summary.dataset.portalTranslate = 'off';
      const meta = localNode('small', `${typeName(item.actionType)} · ${statusName(item.status)} · versión ${item.version}`,`${typeName(item.actionType,true)} · ${statusName(item.status,true)} · version ${item.version}`);
      const open = action(row, selected?.id === item.id ? 'Abierta' : 'Ver propuesta', () => void openApproval(item.id));
      open.setAttribute('aria-pressed', String(selected?.id === item.id)); row.prepend(heading, summary, meta); list.append(row);
    }
    const pageActions = node('div', undefined, 'ocs-staff-approval-pagination');
    if (cursorHistory.length > 1) action(pageActions, 'Anterior', () => { cursorHistory.pop(); selected = null;selectedId='';applyDraft=null; void load(); });
    if (nextCursor) action(pageActions, 'Siguiente', () => { cursorHistory.push(nextCursor); selected = null;selectedId='';applyDraft=null; void load(); });
    if (pageActions.childElementCount) list.append(pageActions); layout.append(list);
    const detail = node('section', undefined, 'ocs-staff-approval-detail');
    if (!selected) detail.append(node('h2', 'Revisión de propuesta'), node('p', 'Selecciona una propuesta para revisar su contenido y estado.'));
    else {
      const detailTitle = node('h2', selected.title); detailTitle.dataset.portalTranslate = 'off';detailTitle.tabIndex=-1; detail.append(detailTitle);const source=node('p');source.dataset.approvalSource='';bind(source,{es:approvalSourceLabel(selected,{detail:true}),en:approvalSourceLabel(selected,{detail:true,english:true})},document);detail.append(source);if(selected.appliedTaskId){const applied=node('p');applied.dataset.approvalAppliedTask='';bind(applied,{es:'Tarea ya aplicada · '+selected.appliedTaskId,en:'Task already applied · '+selected.appliedTaskId},document);detail.append(applied);}
      const state = localNode('p', `Tipo: ${typeName(selected.actionType)} · Estado: ${statusName(selected.status)} · Versión ${selected.version}`,`Type: ${typeName(selected.actionType,true)} · Status: ${statusName(selected.status,true)} · Version ${selected.version}`); state.className = 'ocs-staff-auth-note'; detail.append(state);
      const previewLabels = { recipientLabel: 'Destinatario', subject: 'Subject · EN', subjectEs: 'Subject · ES', content: 'Content · EN', ctaLabel: 'Botón de portal', ctaPath: 'Ruta de portal', documentLabel: 'Documento', modelLabel: 'Modelo', actionScope: 'Alcance', taskPriority: 'Prioridad', taskDueInDays: 'Vencimiento (días)', automationRuleName: 'Regla', automationEventType: 'Evento', candidateDisplayName: 'Nombre del cliente', candidateAddressLine1: 'Dirección', candidateCity: 'Ciudad', candidateRegion: 'Estado', candidatePostalCode: 'Código postal', candidateLossType: 'Tipo de pérdida', candidateLossDate: 'Fecha de pérdida', mortgageLenderName: 'Prestamista hipotecario', mortgageLoanStatus: 'Estado del préstamo', mortgageEscrowStatus: 'Estado de escrow', mortgageLastVerifiedOn: 'Hipoteca verificada el' };
      const previewEnglish={recipientLabel:'Recipient',subject:'Subject · EN',subjectEs:'Subject · ES',content:'Content · EN',ctaLabel:'Portal button',ctaPath:'Portal path',documentLabel:'Document',modelLabel:'Model',actionScope:'Scope',taskPriority:'Priority',taskDueInDays:'Due in days',automationRuleName:'Rule',automationEventType:'Event',candidateDisplayName:'Client name',candidateAddressLine1:'Address',candidateCity:'City',candidateRegion:'State',candidatePostalCode:'Postal code',candidateLossType:'Loss type',candidateLossDate:'Loss date',mortgageLenderName:'Mortgage lender',mortgageLoanStatus:'Loan status',mortgageEscrowStatus:'Escrow status',mortgageLastVerifiedOn:'Mortgage last verified'};
      for (const [key, label] of Object.entries(previewLabels)) if (selected.preview[key]!==undefined&&selected.preview[key]!==null&&selected.preview[key]!==''){const line=node('p'),labelNode=localNode('span',label+': ',previewEnglish[key]+': '),value=node('span',String(selected.preview[key]));value.dataset.portalTranslate='off';line.append(labelNode,value);detail.append(line);}
      if (selected.preview.details) { const details = node('p', selected.preview.details); details.dataset.portalTranslate = 'off'; detail.append(details); }
      if (selected.actionType === 'email_draft' && selected.preview.contentEs) { const spanish = node('p', `Content · ES: ${selected.preview.contentEs}`); spanish.dataset.portalTranslate = 'off'; detail.append(spanish); }
      if (selected.status === 'draft' && selected.actionType !== 'signature_packet' && !isStaffDocumentProposal(selected) && PREVIEW_FIELDS[selected.actionType] && capabilities.has('approvals.write')&&approvalSourceMutationAllowed(selected)) {
        const form = node('form', undefined, 'ocs-staff-approval-form');
        const intake = selected.actionType === 'client_claim_intake';
        let title; let summary;
        if (!intake) {
          const titleLabel = node('label', 'Título'); title = node('input'); title.name = 'title'; title.value = selected.title; title.required = true; title.maxLength = 200; titleLabel.append(title);
          const summaryLabel = node('label', 'Resumen'); summary = node('textarea'); summary.name = 'summary'; summary.value = selected.summary; summary.maxLength = 2000; summary.rows = 3; summaryLabel.append(summary);
          form.append(titleLabel, summaryLabel);
        }
        const previewInputs = {};
        for (const [name, labelText, kind, maxLength, required] of PREVIEW_FIELDS[selected.actionType]) {
          const label = node('label', labelText); let input;
          if (kind.startsWith('select:')) {
            input = node('select'); const choices = kind === 'select:loss' ? LOSS_TYPES : kind === 'select:loan' ? MORTGAGE_LOAN_STATES : MORTGAGE_ESCROW_STATES;
            const empty = node('option', 'Selecciona una opción'); empty.value = ''; input.append(empty);
            for (const [value, optionLabel] of choices) { const option = node('option', optionLabel); option.value = value; input.append(option); }
          } else input = node(kind === 'textarea' ? 'textarea' : 'input');
          input.name = name; input.value = selected.preview[name] || ''; input.required = required; if (kind === 'date') input.type = 'date'; if (kind === 'text') input.maxLength = maxLength; if (kind === 'textarea') { input.maxLength = maxLength; input.rows = name === 'content' ? 7 : 3; }
          if (name === 'candidateRegion') input.pattern = '[A-Z]{2}';
          label.append(input); form.append(label); previewInputs[name] = input;
        }
        const save = node('button', busy ? 'Guardando…' : 'Guardar borrador', 'btn sm primary'); save.type = 'submit'; save.disabled = busy; form.append(save);
        form.addEventListener('submit', event => {
          event.preventDefault(); if (!current()||!form.isConnected||writer.view().locked||loading||!form.reportValidity()) return;
          const fields = {};
          if (!intake) { fields.title = title.value.trim(); fields.summary = summary.value.trim(); }
          fields.preview = Object.fromEntries(Object.entries(previewInputs).map(([key, input]) => [key, input.value.trim()]));
          void mutate('update',fields);
        }); detail.append(form);
      }
      if (selected.status === 'draft' && capabilities.has('approvals.write')&&approvalSourceMutationAllowed(selected)) action(detail, busy ? 'Enviando a revisión…' : 'Enviar a revisión', () => void mutate('submit'), { disabled: busy });
      if (['draft','pending'].includes(selected.status) && capabilities.has('approvals.read') && capabilities.has('approvals.write')) {
        if (cancelConfirmId === selected.id) {
          const confirmation = node('section', undefined, 'ocs-staff-approval-confirm'); confirmation.setAttribute('role', 'group');
          const confirmationTitle = node('h3', '¿Cancelar este borrador?'); confirmationTitle.id = 'ocs-staff-approval-cancel-title'; confirmation.setAttribute('aria-labelledby', confirmationTitle.id);
          const confirmationText = node('p', 'El borrador quedará cancelado en esta agencia y ya no podrá enviarse a revisión. No se ejecutará ninguna acción externa.');
          confirmation.append(confirmationTitle, confirmationText);
          action(confirmation, 'Volver', () => { cancelConfirmId = ''; render(); }, { disabled: busy });
          action(confirmation, busy ? 'Cancelando…' : 'Confirmar cancelación', () => { cancelConfirmId = ''; void mutate('cancel'); }, { disabled: busy, primary: true });
          detail.append(confirmation);
        } else action(detail, 'Cancelar borrador', () => { cancelConfirmId = selected.id; render(); }, { disabled: busy });
      }
      if (selected.status === 'pending' && capabilities.has('approvals.decide')&&approvalSourceMutationAllowed(selected)) {
        const independence=node('p');bind(independence,{es:'La decisión debe registrarla una persona distinta de quien creó la propuesta. El servidor verifica la independencia.',en:'A person other than the requester must record the decision. The server verifies independence.'},document);detail.append(independence);
        const noteLabel = node('label', 'Nota de revisión (opcional)'); const decisionNote = node('textarea'); decisionNote.maxLength = 1000; noteLabel.append(decisionNote); detail.append(noteLabel);
        action(detail, busy ? 'Procesando…' : 'Aprobar propuesta', () => void mutate('decision',{decision:'approve',decisionNote:decisionNote.value.trim()}), { disabled: busy, primary: true });
        action(detail, busy ? 'Procesando…' : 'Rechazar propuesta', () => void mutate('decision',{decision:'reject',decisionNote:decisionNote.value.trim()}), { disabled: busy });
      }
      if (selected.status !== 'draft' && !(selected.status === 'pending' && capabilities.has('approvals.decide')&&approvalSourceMutationAllowed(selected))) detail.append(messageBox('Esta propuesta es de solo lectura para tu rol o estado actual.'));
      renderTaskApplication(detail);renderDocumentSource(detail);renderDocumentApplication(detail);renderSignatureSource(detail);renderSignature(detail);
      action(detail, 'Actualizar detalle', () => void refreshSelected(), { disabled: busy });
    }
    layout.append(detail); root.append(layout);for(const input of root.querySelectorAll('input,select,textarea'))input.disabled=loading||busy||writer.view().locked;for(const button of root.querySelectorAll('button'))if(!button.closest('[data-approval-write-recovery]')&&!button.hasAttribute('data-approval-signature-read')&&!['Ver propuesta','Abierta','Actualizar detalle','Reintentar','Anterior','Siguiente','Aplicar filtros'].includes(button.textContent))button.disabled=button.disabled||writer.view().locked;
  }
  return Object.freeze({current,blocked:()=>writer.view().locked,mount(target){if(disposed||!current())return;if(!target||typeof target.replaceChildren!=='function')throw TypeError('A mount element is required.');root=target;if(!initialized){initialized=true;void load().then(()=>{if(current())root?.querySelector('.ocs-staff-approval-detail h2')?.focus();});}else render();},refresh:load,dispose(){if(disposed)return;disposed=true;readEpoch++;clearSignature();writer.dispose();clearPrivate();root?.replaceChildren();root=null;}});
}
