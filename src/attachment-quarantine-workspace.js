import { associateAttachmentClassificationDemo, associateServerAttachmentClassificationDemo, beginAttachmentClaimDocumentRegistrationDemo, beginServerAttachmentClaimDocumentRegistrationDemo, cleanupSoftDeletedAttachmentQuarantineAssociationDemo, clearAttachmentClassificationAssociationDemo, clearServerAttachmentClassificationAssociationDemo, completeAttachmentClaimDocumentRegistrationDemo, completeServerAttachmentClaimDocumentRegistrationDemo, createAttachmentClassificationDraft, createAttachmentQuarantineDemo, createAttachmentQuarantineAgencyStorage, deleteAttachmentQuarantineDemo, getAttachmentQuarantineAnnotation, listAttachmentQuarantineDemo, recordAttachmentScannerSimulation, reconcileSoftDeletedAttachmentQuarantineAssociationsDemo, reviewAttachmentClassificationDraft } from './attachment-quarantine-demo.js';
import { SYNTHETIC_ATTACHMENT_FILE_NAMES } from './attachment-quarantine-fixtures.js';
import { INCOMING_ATTACHMENT_CATEGORIES } from './email-attachment-policy.js';

export function attachmentClaimChoiceLabel(claim,translateText=value=>value){const reference=claim?.claimNumber||claim?.reference||translateText('Claim demo'),clientName=claim?.clientName||translateText('Cliente demo');return `${reference} · ${clientName}`}

const statusCopy={
  rejected_by_policy:'Rechazado por la allowlist local; no se creó cuarentena.',
  quarantine_pending_simulation:'Metadatos aceptados por política; análisis pendiente. No se guardó un archivo.',
  scanner_clean_simulated:'Resultado limpio simulado; ningún antivirus se ejecutó.',
  scanner_rejected_simulated:'Rechazo simulado; ningún antivirus se ejecutó.',
  classification_draft:'Borrador de clasificación local pendiente de revisión humana.',
  classification_approved_local:'Clasificación aprobada localmente; pendiente de una elección manual de claim para registrar solo metadatos.',
  classification_associated_demo:'Vinculado a un borrador ficticio del inbox; no crea una relación real.',
  metadata_document_registered_demo:'Ficha metadata-only registrada en un claim OCS; el archivo no fue recibido ni está disponible.',
  classification_rejected_local:'Clasificación rechazada localmente; no se creó asociación.',
};

export function mountAttachmentQuarantineWorkspace({container,policy=()=>null,evaluateMetadata=null,listQuarantineRecords=null,createQuarantineRecord=null,transitionQuarantineRecord=null,listClaims=null,registerClaimDocument=null,openClaimDocument=null,canManage=()=>true,scopeKey=()=>'',tenantId='',intakeScopeKey=()=>'',storage:rawStorage=globalThis.localStorage,confirmAction=message=>globalThis.confirm(message),listIntakeDrafts=()=>[],loadIntakeDrafts=async()=>[],translateText=value=>value}={}){
  if(!container)return null;
  const storage=createAttachmentQuarantineAgencyStorage(rawStorage,tenantId);
  const section=document.createElement('section');section.className='card';section.dataset.attachmentQuarantineDemo='';section.setAttribute('aria-labelledby','attachment-quarantine-demo-title');
  const remoteMode=[listQuarantineRecords,createQuarantineRecord,transitionQuarantineRecord].every(handler=>typeof handler==='function');
  const remoteState={items:[],nextCursor:null,loading:false,error:'',annotationError:'',scope:null},busyTransitions=new Set();
  const title=document.createElement('h3');title.id='attachment-quarantine-demo-title';title.className='cardtitle';title.textContent='Cuarentena de adjuntos · simulación local';section.append(title);
  const note=document.createElement('p');note.className='smalltxt';note.textContent=remoteMode?'Los estados se guardan en el API local de OCS. Solo se manejan metadatos ficticios: no se reciben emails ni archivos, no se guardan bytes y no se ejecuta antivirus. Las asociaciones de inbox y las referencias de documentos son anotaciones locales de esta demo.':'Solo metadatos ficticios. No selecciones ni subas archivos: no se guardan bytes y no se ejecuta ClamAV ni otro antivirus. Los resultados de análisis son simulados. Tras revisión humana puedes elegir manualmente un claim autorizado para registrar una ficha OCS metadata-only, interna y sin archivo disponible.';section.append(note);
  const form=document.createElement('form');form.dataset.attachmentQuarantineForm='';
  const label=(text,control)=>{const node=document.createElement('label');node.className='field';node.append(document.createTextNode(text),control);return node};
  const fileName=document.createElement('select');fileName.name='fileName';for(const value of SYNTHETIC_ATTACHMENT_FILE_NAMES){const option=document.createElement('option');option.value=value;option.textContent=value;fileName.append(option)}form.append(label('Nombre ficticio (no es un archivo)',fileName));
  const category=document.createElement('select');category.name='category';for(const [key,value] of Object.entries(INCOMING_ATTACHMENT_CATEGORIES)){const option=document.createElement('option');option.value=key;option.textContent=value.label;category.append(option)}form.append(label('Categoría ficticia',category));
  const mediaType=document.createElement('select');mediaType.name='mediaType';for(const [value,text] of [['application/pdf','PDF'],['image/jpeg','JPEG'],['image/png','PNG'],['application/zip','ZIP · no permitido']]){const option=document.createElement('option');option.value=value;option.textContent=text;mediaType.append(option)}form.append(label('MIME sintético',mediaType));
  const sizeBytes=document.createElement('select');sizeBytes.name='sizeMegabytes';for(const mb of [0.5,1,2,5,8,10,11]){const option=document.createElement('option');option.value=String(mb);option.textContent=`${mb} MB`;sizeBytes.append(option)}sizeBytes.value='2';form.append(label('Tamaño sintético',sizeBytes));
  const submit=document.createElement('button');submit.type='submit';submit.className='btn sm primary';submit.textContent='Simular entrada de metadatos';form.append(submit);
  const feedback=document.createElement('p');feedback.className='smalltxt';feedback.setAttribute('role','status');feedback.textContent='Esta interacción no recibe emails ni archivos.';form.append(feedback);section.append(form);
  const list=document.createElement('div');list.dataset.attachmentQuarantineList='';section.append(list);const claimChoices={items:[],nextCursor:null,loading:false,error:''},busyRegistrations=new Set();

  function currentScope(){try{return String(scopeKey())}catch{return ''}}
  function authorized(){try{return canManage()===true}catch{return false}}
  function clearRemoteContext(message){remoteState.items=[];remoteState.nextCursor=null;remoteState.annotationError='';claimChoices.items=[];claimChoices.nextCursor=null;claimChoices.error='';remoteState.scope=currentScope();if(message)remoteState.error=message}
  function currentRequestContext(scope){return authorized()&&currentScope()===scope}
  function isAuthorizationFailure(error){return error?.status===401||error?.status===403||/solo está disponible para Admin en desarrollo local/i.test(String(error?.message||''))}

  function projectRemoteRecord(record){let annotation={};try{annotation={...(getAttachmentQuarantineAnnotation(record.id,storage)??{})}}catch(error){remoteState.annotationError=`Los registros API siguen disponibles, pero las anotaciones locales no se pudieron leer: ${error.message}`}if(annotation.documentRegistration?.scopeKey!==currentScope())delete annotation.documentRegistration;return {...record,evaluation:{accepted:true,reason:'accepted',policyVersion:record.policyVersion,metadataOnly:true,externalServices:false},simulationOnly:true,classificationDraft:record.classificationDraftStatus?{id:`server-${record.id}`,category:record.category,status:record.classificationDraftStatus,clientId:null,claimId:null,externalServices:false,...(annotation.intakeDraft?{intakeDraft:annotation.intakeDraft,associationStatus:'local_demo_only'}:{})}:null,...(annotation.documentRegistration?{documentRegistration:annotation.documentRegistration}:{})}}
  function upsertRemoteRecord(record){if(!record)return;remoteState.items=remoteState.items.filter(item=>item.id!==record.id);if(record.status!=='deleted_local')remoteState.items.unshift(projectRemoteRecord(record));renderList()}
  async function refreshRemote({cursor=null,append=false}={}){
    if(!remoteMode||remoteState.loading)return;
    const requestScope=currentScope();
    if(!authorized()){clearRemoteContext('El rol o permiso actual no puede ver la cuarentena.');renderList();return}
    if(remoteState.scope!==null&&remoteState.scope!==requestScope)clearRemoteContext('Cambió la agencia o el rol; actualiza para cargar el contexto vigente.');
    remoteState.scope=requestScope;
    remoteState.loading=true;remoteState.error='';remoteState.annotationError='';renderList();
    try{
      const page=await listQuarantineRecords(cursor);
      if(!currentRequestContext(requestScope)){clearRemoteContext('Cambió el rol, permiso o agencia; se descartó la respuesta anterior.');return}
      if(!page||!Array.isArray(page.items)||!(page.nextCursor===null||typeof page.nextCursor==='string')||page.externalServices!==false)throw new Error('La API devolvió una página de cuarentena inválida.');
      try{await reconcileSoftDeletedAttachmentQuarantineAssociationsDemo({storage,listDeletedRecords:ids=>listQuarantineRecords(null,{status:'deleted_local',ids})})}
      catch(error){if(!currentRequestContext(requestScope)||isAuthorizationFailure(error)){clearRemoteContext('Cambió el rol, permiso o agencia; se descartaron los datos que ya no están autorizados.');return}remoteState.annotationError='La lista se actualizó, pero no se pudieron reconciliar todas las anotaciones de Inbox. Actualiza de nuevo antes de usar esos vínculos.'}
      if(!currentRequestContext(requestScope)){clearRemoteContext('Cambió el rol, permiso o agencia; se descartó la respuesta anterior.');return}
      const projected=page.items.filter(item=>item.status!=='deleted_local').map(projectRemoteRecord);
      remoteState.items=append?[...remoteState.items,...projected.filter(item=>!remoteState.items.some(current=>current.id===item.id))]:projected;
      remoteState.nextCursor=page.nextCursor;
    }catch(error){if(isAuthorizationFailure(error)||!currentRequestContext(requestScope))clearRemoteContext('El acceso a cuarentena cambió; se borró la lista que ya no está autorizada.');else remoteState.error=error.message}
    finally{remoteState.loading=false;renderList()}
  }
  async function persistRemoteTransition(recordId,command){const record=remoteState.items.find(item=>item.id===recordId);if(!record)throw new Error('El registro ya no está en la página visible; actualiza la lista.');if(busyTransitions.has(recordId))return;const requestScope=currentScope();if(!currentRequestContext(requestScope))throw new Error('El rol, permiso o agencia cambió; actualiza la vista.');busyTransitions.add(recordId);renderList();try{const updated=await transitionQuarantineRecord(record,command);if(!currentRequestContext(requestScope)){clearRemoteContext('Cambió el rol, permiso o agencia; se descartó la respuesta anterior.');return}if(!updated||updated.id!==record.id||updated.version!==record.version+1||updated.externalServices!==false||updated.containsFileBytes!==false)throw new Error('OCS no confirmó la transición metadata-only esperada.');cleanupSoftDeletedAttachmentQuarantineAssociationDemo(updated,{storage});upsertRemoteRecord(updated);return updated}catch(error){if(isAuthorizationFailure(error)){clearRemoteContext('El acceso a cuarentena cambió; se borró la lista que ya no está autorizada.')}else if(error.status===412||error.status===404)await refreshRemote();throw error}finally{busyTransitions.delete(recordId);renderList()}}

  async function loadClaimChoices(cursor=null){if(typeof listClaims!=='function'||claimChoices.loading)return;const requestScope=currentScope();if(!currentRequestContext(requestScope)){clearRemoteContext('El rol, permiso o agencia cambió; se limpiaron los claims.');claimChoices.error='El rol, permiso o agencia cambió; actualiza la vista antes de cargar claims.';renderList();return}claimChoices.loading=true;claimChoices.error='';renderList();try{const page=await listClaims(cursor);if(!currentRequestContext(requestScope)){clearRemoteContext('Cambió el rol, permiso o agencia; se descartaron los claims.');claimChoices.error='Cambió el rol, permiso o agencia durante la carga; los claims no se aplicaron.';return}if(!page||!Array.isArray(page.items)||!(page.nextCursor===null||typeof page.nextCursor==='string'))throw new Error('La API devolvió una página de claims inválida.');claimChoices.items=cursor?[...claimChoices.items,...page.items.filter(item=>!claimChoices.items.some(current=>current.id===item.id))]:page.items;claimChoices.nextCursor=page.nextCursor}catch(error){if(isAuthorizationFailure(error)){clearRemoteContext('El acceso a cuarentena cambió; se limpiaron los claims no autorizados.');claimChoices.error='El acceso cambió; no se cargaron claims autorizados.'}else claimChoices.error=error.message}finally{claimChoices.loading=false;renderList()}}

  function renderList(){
    list.replaceChildren();
    if(remoteMode){const scope=currentScope();if(!authorized()){clearRemoteContext();const denied=document.createElement('p');denied.className='smalltxt';denied.setAttribute('role','status');denied.textContent='La cuarentena está oculta porque el rol o permiso actual no permite consultarla.';list.append(denied);return}if(remoteState.scope!==null&&remoteState.scope!==scope)clearRemoteContext('Cambió la agencia o el rol; actualiza los registros para continuar.');remoteState.scope=scope}
    if(remoteMode){const toolbar=document.createElement('div');toolbar.className='actions';const refresh=document.createElement('button');refresh.type='button';refresh.className='btn sm';refresh.dataset.attachmentQuarantineAction='refresh';refresh.disabled=remoteState.loading;refresh.textContent=remoteState.loading?'Actualizando…':'Actualizar registros';toolbar.append(refresh);list.append(toolbar);if(remoteState.error){const error=document.createElement('p');error.className='error smalltxt';error.setAttribute('role','alert');error.textContent=`No se pudo cargar la cuarentena del API local: ${remoteState.error}`;list.append(error)}if(remoteState.annotationError){const error=document.createElement('p');error.className='error smalltxt';error.setAttribute('role','alert');error.textContent=remoteState.annotationError;list.append(error)}if(remoteState.loading&&!remoteState.items.length){const loading=document.createElement('p');loading.className='smalltxt';loading.setAttribute('role','status');loading.textContent='Cargando registros de cuarentena…';list.append(loading);return}}
    let records;
    try{records=remoteMode?remoteState.items:listAttachmentQuarantineDemo(storage)}catch(error){const failure=document.createElement('p');failure.className='error smalltxt';failure.setAttribute('role','alert');failure.textContent=error.message;list.append(failure);return}
    let intakeRecords=null;try{const candidate=listIntakeDrafts();if(Array.isArray(candidate))intakeRecords=candidate}catch{}
    if(!records.length){const empty=document.createElement('p');empty.className='smalltxt';empty.textContent=remoteState.error?'No se muestran registros locales alternativos para evitar una vista desactualizada.':remoteState.loading?'Cargando registros de cuarentena…':'No hay registros de cuarentena sintéticos.';list.append(empty);return}
    for(const record of records){
      const row=document.createElement('article');row.className='record-row';row.dataset.attachmentQuarantineId=record.id;
      const copy=document.createElement('div');const heading=document.createElement('strong');heading.textContent=`${record.fileName} · ${INCOMING_ATTACHMENT_CATEGORIES[record.category]?.label||'Categoría desconocida'}`;
      const detail=document.createElement('p');detail.className='smalltxt';const displayStatus=record.documentRegistration?.documentId?'metadata_document_registered_demo':record.status;detail.textContent=`${record.mediaType} · ${Math.round(record.sizeBytes/1048576*10)/10} MB · ${statusCopy[displayStatus]||'Estado desconocido'}`;copy.append(heading,detail);
      const actions=document.createElement('div');actions.className='actions';
      const details=document.createElement('details');const summary=document.createElement('summary');summary.textContent='Ver metadatos/resultado';const metadata=document.createElement('pre');metadata.className='smalltxt';metadata.textContent=JSON.stringify({category:record.category,mediaType:record.mediaType,sizeBytes:record.sizeBytes,policyEvaluation:record.evaluation,scannerResult:record.scannerResult,scannerEvidence:record.scannerEvidence,simulationOnly:record.simulationOnly,containsFileBytes:record.containsFileBytes,classificationDraft:record.classificationDraft,documentRegistration:record.documentRegistration??null},null,2);details.append(summary,metadata);actions.append(details);
      if(record.status==='quarantine_pending_simulation')for(const [outcome,text] of [['clean','Simular resultado limpio'],['rejected','Simular rechazo']]){const button=document.createElement('button');button.type='button';button.className='btn sm';button.dataset.attachmentQuarantineAction='scan';button.dataset.outcome=outcome;button.dataset.recordId=record.id;button.textContent=text;actions.append(button)}
      if(record.status==='scanner_clean_simulated'){const button=document.createElement('button');button.type='button';button.className='btn sm primary';button.dataset.attachmentQuarantineAction='draft';button.dataset.recordId=record.id;button.textContent='Crear borrador de clasificación';actions.append(button)}
      if(record.status==='classification_draft')for(const [decision,text] of [['approve','Aprobar clasificación demo'],['reject','Rechazar clasificación demo']]){const button=document.createElement('button');button.type='button';button.className='btn sm';button.dataset.attachmentQuarantineAction='review';button.dataset.decision=decision;button.dataset.recordId=record.id;button.textContent=text;actions.append(button)}
      if(record.status==='classification_approved_local'){
        const registration=record.documentRegistration;
        if(registration?.documentId){const documentLink=document.createElement('p');documentLink.className='smalltxt';documentLink.textContent=`Ficha metadata-only registrada en el claim ${registration.claimId} · documento ${registration.documentId}. No hay bytes ni descarga disponible.`;const openClaim=document.createElement('button');openClaim.type='button';openClaim.className='btn sm';openClaim.dataset.attachmentQuarantineAction='open-claim-document';openClaim.dataset.recordId=record.id;openClaim.textContent='Abrir claim · Documentos';actions.append(documentLink,openClaim)}
        else if(record.classificationDraft?.intakeDraft){const linked=record.classificationDraft.intakeDraft,liveIntake=(listIntakeDrafts()||[]).find(item=>item.id===linked.id),exists=(listIntakeDrafts()||[]).some(item=>item.id===linked.id);const intake=document.createElement('p');intake.className=exists?'smalltxt':'error smalltxt';intake.textContent=exists?`Anotación local de inbox: ${liveIntake?.fields?.displayName||linked.displayName||'intake demo'} · no modifica el registro del API.`:`La anotación local apunta al intake ${linked.sourceMessageId}, que ya no está disponible.`;const clear=document.createElement('button');clear.type='button';clear.className='btn sm';clear.dataset.attachmentQuarantineAction='clear-association';clear.dataset.recordId=record.id;clear.textContent='Desvincular anotación local';actions.append(intake,clear)}
        else{
          if(claimChoices.error){const claimError=document.createElement('p');claimError.className='error smalltxt';claimError.setAttribute('role','alert');claimError.textContent=`No se pudieron cargar claims: ${claimChoices.error}`;actions.append(claimError)}
          if(!claimChoices.items.length){const loadClaims=document.createElement('button');loadClaims.type='button';loadClaims.className='btn sm';loadClaims.dataset.attachmentQuarantineAction='load-claims';loadClaims.dataset.recordId=record.id;loadClaims.disabled=claimChoices.loading;loadClaims.textContent=claimChoices.loading?'Cargando claims…':'Cargar claims autorizados';actions.append(loadClaims)}
          else{
            const select=document.createElement('select');select.dataset.attachmentClaimSelect='';select.setAttribute('aria-label','Claim OCS autorizado para registrar los metadatos');const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent=registration?'Claim fijado para reintento…':'Selecciona manualmente el claim correcto…';select.append(placeholder);
            for(const claim of claimChoices.items){const option=document.createElement('option');option.value=claim.id;option.textContent=attachmentClaimChoiceLabel(claim,translateText);option.disabled=Boolean(registration&&registration.claimId!==claim.id);select.append(option)}
            if(registration)select.value=registration.claimId;
            const createDocument=document.createElement('button');createDocument.type='button';createDocument.className='btn sm primary';createDocument.dataset.attachmentQuarantineAction='register-document';createDocument.dataset.recordId=record.id;createDocument.disabled=busyRegistrations.has(record.id)||claimChoices.loading||!select.value||typeof registerClaimDocument!=='function';createDocument.textContent=busyRegistrations.has(record.id)?'Registrando metadata…':registration?'Reintentar registro en el mismo claim':'Registrar metadatos en expediente demo';select.addEventListener('change',()=>{createDocument.disabled=busyRegistrations.has(record.id)||claimChoices.loading||!select.value||typeof registerClaimDocument!=='function'});actions.append(select,createDocument);
            if(claimChoices.nextCursor){const moreClaims=document.createElement('button');moreClaims.type='button';moreClaims.className='btn sm';moreClaims.dataset.attachmentQuarantineAction='load-more-claims';moreClaims.dataset.recordId=record.id;moreClaims.disabled=claimChoices.loading;moreClaims.textContent=claimChoices.loading?'Cargando…':'Cargar más claims';actions.append(moreClaims)}
            const claimNote=document.createElement('p');claimNote.className='smalltxt';claimNote.textContent=registration?'Reintento seguro: el claim y la clave idempotente quedan fijados hasta recibir confirmación.':'La elección es manual. El registro OCS será metadata-only e interno, sin bytes; nunca se publica al Portal.';actions.append(claimNote);
          }
        }
        if(intakeRecords?.length){
          const select=document.createElement('select');select.dataset.attachmentIntakeSelect='';select.setAttribute('aria-label','Borrador ficticio del inbox para vincular');const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Selecciona un borrador de intake…';select.append(placeholder);
          for(const intake of intakeRecords){const option=document.createElement('option');option.value=intake.id;option.textContent=`${intake.fields?.displayName||'Cliente demo'} · ${intake.sourceTitle||intake.sourceMessageId}`;select.append(option)}
          const associate=document.createElement('button');associate.type='button';associate.className='btn sm primary';associate.dataset.attachmentQuarantineAction='associate';associate.dataset.recordId=record.id;associate.textContent='Vincular a intake demo';associate.disabled=true;select.addEventListener('change',()=>{associate.disabled=!select.value});actions.append(select,associate);
        }else{const message=document.createElement('p');message.className='smalltxt';message.textContent=intakeRecords?'El inbox no contiene borradores sintéticos disponibles.':'Carga el inbox demo para buscar borradores de intake.';const load=document.createElement('button');load.type='button';load.className='btn sm';load.dataset.attachmentQuarantineAction='load-intake';load.dataset.recordId=record.id;load.textContent='Cargar borradores de inbox demo';actions.append(message,load)}
      }
      if(record.status==='classification_associated_demo'){
        const linked=record.classificationDraft.intakeDraft,liveIntake=intakeRecords?.find(intake=>intake.id===linked.id),exists=intakeRecords?.some(intake=>intake.id===linked.id);
        const intake=document.createElement('p');intake.className=exists===false?'error smalltxt':'smalltxt';
        intake.textContent=exists===false?`El borrador ${linked.sourceMessageId} ya no está en el inbox; este vínculo demo quedó huérfano.`:liveIntake?`Vínculo demo: ${liveIntake.fields.displayName} · ${liveIntake.sourceTitle} · ${liveIntake.reviewStatus==='pending_review'?'intake en revisión humana':'intake pendiente de clasificación'}. Sin asociación real.`:`Vínculo demo: ${linked.displayName} · carga el inbox para comprobar el estado vigente.`;
        const clear=document.createElement('button');clear.type='button';clear.className='btn sm';clear.dataset.attachmentQuarantineAction='clear-association';clear.dataset.recordId=record.id;clear.textContent='Desvincular borrador demo';actions.append(intake,clear)
      }
      const remove=document.createElement('button');remove.type='button';remove.className='btn sm danger';remove.dataset.attachmentQuarantineAction='delete';remove.dataset.recordId=record.id;remove.disabled=busyRegistrations.has(record.id)||busyTransitions.has(record.id);remove.textContent=remoteMode?'Eliminar registro (soft-delete)':'Eliminar registro demo';actions.append(remove);
      row.append(copy,actions);list.append(row);
    }
    if(remoteMode&&remoteState.nextCursor){const more=document.createElement('button');more.type='button';more.className='btn sm';more.dataset.attachmentQuarantineAction='load-more-records';more.disabled=remoteState.loading;more.textContent=remoteState.loading?'Cargando…':'Cargar más registros';list.append(more)}
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    const requestScope=currentScope();
    if(remoteMode&&!currentRequestContext(requestScope)){
      clearRemoteContext('El rol, permiso o agencia cambió; actualiza la vista antes de simular una entrada.');
      renderList();
      feedback.textContent='El contexto actual no está autorizado; no se evaluaron ni crearon metadatos.';
      feedback.className='error smalltxt';
      feedback.setAttribute('role','alert');
      return;
    }
    submit.disabled=true;feedback.className='smalltxt';feedback.setAttribute('role','status');feedback.textContent='Evaluando con la política guardada por el servidor…';
    try{
      const activePolicy=typeof policy==='function'?policy():policy;
      if(typeof evaluateMetadata!=='function')throw new Error('No está disponible la evaluación server-authoritative de metadatos.');
      const metadata={category:category.value,fileName:fileName.value,mediaType:mediaType.value,sizeBytes:Math.round(Number(sizeBytes.value)*1048576)};
      const evaluation=await evaluateMetadata(metadata,activePolicy);
      if(remoteMode&&!currentRequestContext(requestScope)){
        clearRemoteContext('Cambió el rol, permiso o agencia durante la evaluación; se descartó el resultado y no se creó la entrada.');
        renderList();
        feedback.textContent='Cambió el contexto durante la evaluación; no se creó ninguna entrada.';
        feedback.className='error smalltxt';
        feedback.setAttribute('role','alert');
        return;
      }
      if(remoteMode){
        if(!evaluation.accepted){feedback.textContent=`Metadatos rechazados por la política (${evaluation.reason}); no se creó una entrada.`;feedback.className='error smalltxt';feedback.setAttribute('role','alert');return}
        const record=await createQuarantineRecord(metadata,activePolicy);
        if(!currentRequestContext(requestScope)){
          clearRemoteContext('La entrada se completó en la agencia que inició la operación; el contexto actual cambió y su respuesta se descartó.');
          renderList();
          feedback.textContent='La operación terminó bajo el contexto que la inició. Su respuesta se ocultó porque cambió la agencia, rol o permiso; vuelve al contexto original y actualiza para confirmar.';
          feedback.className='smalltxt';
          feedback.setAttribute('role','status');
          return;
        }
        if(!record||record.status!=='quarantine_pending_simulation'||record.externalServices!==false||record.containsFileBytes!==false)throw new Error('OCS no confirmó una entrada ficticia metadata-only.');
        upsertRemoteRecord(record);feedback.textContent='Entrada creada en el API local; no se recibió ni guardó archivo y no se inició un análisis.';feedback.className='smalltxt';feedback.setAttribute('role','status');return
      }
      const record=createAttachmentQuarantineDemo({metadata,evaluation,storage});
      feedback.textContent=record.duplicate?'Entrada repetida detectada por coincidencia exacta de metadatos; se conserva el registro local existente.':record.status==='rejected_by_policy'?`Metadatos rechazados por la política (${record.evaluation.reason}); no se guardó un archivo.`:'Metadatos en cuarentena simulada; no se guardó un archivo ni se inició un análisis.';
      feedback.className=record.status==='rejected_by_policy'?'error smalltxt':'smalltxt';feedback.setAttribute('role',record.status==='rejected_by_policy'?'alert':'status');
      renderList();
    }catch(error){feedback.textContent=translateText(error.message);feedback.className='error smalltxt';feedback.setAttribute('role','alert')}
    finally{submit.disabled=false}
  });
  list.addEventListener('click',async event=>{
    const button=event.target.closest('button[data-attachment-quarantine-action]');if(!button)return;
    try{
      if(button.dataset.attachmentQuarantineAction==='refresh'){await refreshRemote();feedback.textContent=remoteState.error?`Error al actualizar: ${remoteState.error}`:'Cuarentena actualizada desde el API local.';feedback.className=remoteState.error?'error smalltxt':'smalltxt';feedback.setAttribute('role',remoteState.error?'alert':'status');return}
      else if(button.dataset.attachmentQuarantineAction==='load-more-records'){await refreshRemote({cursor:remoteState.nextCursor,append:true});return}
      else if(button.dataset.attachmentQuarantineAction==='scan'){if(remoteMode)await persistRemoteTransition(button.dataset.recordId,{type:'simulate_scan',outcome:button.dataset.outcome});else recordAttachmentScannerSimulation(button.dataset.recordId,button.dataset.outcome,{storage})}
      else if(button.dataset.attachmentQuarantineAction==='draft'){if(remoteMode)await persistRemoteTransition(button.dataset.recordId,{type:'create_classification_draft'});else createAttachmentClassificationDraft(button.dataset.recordId,{storage})}
      else if(button.dataset.attachmentQuarantineAction==='review'){if(remoteMode)await persistRemoteTransition(button.dataset.recordId,{type:'review_classification',decision:button.dataset.decision});else reviewAttachmentClassificationDraft(button.dataset.recordId,button.dataset.decision,{storage})}
      else if(button.dataset.attachmentQuarantineAction==='associate'){
        const row=button.closest('[data-attachment-quarantine-id]'),intakeId=row?.querySelector('[data-attachment-intake-select]')?.value;
        const intake=(listIntakeDrafts()||[]).find(item=>item.id===intakeId);
        if(remoteMode){const record=remoteState.items.find(item=>item.id===button.dataset.recordId),activeIntakeScope=typeof intakeScopeKey==='function'?intakeScopeKey():intakeScopeKey;associateServerAttachmentClassificationDemo(record,intake,{storage,scopeKey:activeIntakeScope});upsertRemoteRecord(record)}else associateAttachmentClassificationDemo(button.dataset.recordId,intake,{storage});
      }
      else if(button.dataset.attachmentQuarantineAction==='clear-association'){if(remoteMode){const activeIntakeScope=typeof intakeScopeKey==='function'?intakeScopeKey():intakeScopeKey;clearServerAttachmentClassificationAssociationDemo(button.dataset.recordId,{storage,scopeKey:activeIntakeScope});upsertRemoteRecord(remoteState.items.find(item=>item.id===button.dataset.recordId))}else clearAttachmentClassificationAssociationDemo(button.dataset.recordId,{storage})}
      else if(button.dataset.attachmentQuarantineAction==='load-claims'){
        await loadClaimChoices();feedback.textContent=claimChoices.error?'No se cargaron claims autorizados.':`Cargados ${claimChoices.items.length} claims autorizados; selecciona el expediente correcto.`;feedback.className=claimChoices.error?'error smalltxt':'smalltxt';feedback.setAttribute('role',claimChoices.error?'alert':'status');return;
      }
      else if(button.dataset.attachmentQuarantineAction==='load-more-claims'){
        await loadClaimChoices(claimChoices.nextCursor);feedback.textContent=claimChoices.error?'No se cargó la página siguiente de claims.':`Cargados ${claimChoices.items.length} claims autorizados.`;feedback.className=claimChoices.error?'error smalltxt':'smalltxt';feedback.setAttribute('role',claimChoices.error?'alert':'status');return;
      }
      else if(button.dataset.attachmentQuarantineAction==='register-document'){
        if(typeof registerClaimDocument!=='function')throw new Error('El registro de documentos no está disponible.');
        const row=button.closest('[data-attachment-quarantine-id]'),claimId=row?.querySelector('[data-attachment-claim-select]')?.value,claim=claimChoices.items.find(item=>item.id===claimId);
        if(!claim)throw new Error('Selecciona un claim autorizado antes de continuar.');
        const requestScope=currentScope();if(!currentRequestContext(requestScope))throw new Error('El rol, permiso o agencia cambió; actualiza la vista antes de registrar.');
        if(busyRegistrations.has(button.dataset.recordId))return;busyRegistrations.add(button.dataset.recordId);button.disabled=true;
        try{const base=remoteMode?remoteState.items.find(item=>item.id===button.dataset.recordId):null;if(remoteMode&&!base)throw new Error('La entrada ya no está disponible en la agencia actual.');const pending=remoteMode?{...base,documentRegistration:beginServerAttachmentClaimDocumentRegistrationDemo(button.dataset.recordId,base.category,claim.id,{storage,scopeKey:requestScope}).documentRegistration}:beginAttachmentClaimDocumentRegistrationDemo(button.dataset.recordId,claim.id,{storage});renderList();const documentRecord=await registerClaimDocument(pending,claim,{scopeKey:requestScope});if(remoteMode&&!currentRequestContext(requestScope)){clearRemoteContext('Cambió el rol, permiso o agencia; la respuesta tardía se descartó. El reintento queda fijado al contexto que inició la operación.');throw new Error('Cambió el contexto durante el registro; la respuesta tardía no se aplicó. Vuelve a la agencia que inició el intento para comprobarlo o reintentar.')}if(remoteMode)completeServerAttachmentClaimDocumentRegistrationDemo(button.dataset.recordId,{claimId:claim.id,documentId:documentRecord.id,storage,scopeKey:requestScope});else completeAttachmentClaimDocumentRegistrationDemo(button.dataset.recordId,{claimId:claim.id,documentId:documentRecord.id,storage});feedback.textContent='Metadatos registrados en el expediente OCS. El documento sigue metadata-only, interno y sin archivo recibido.';feedback.className='smalltxt';feedback.setAttribute('role','status')}
        finally{busyRegistrations.delete(button.dataset.recordId);renderList()}
        return;
      }
      else if(button.dataset.attachmentQuarantineAction==='open-claim-document'){
        const record=(remoteMode?remoteState.items:listAttachmentQuarantineDemo(storage)).find(item=>item.id===button.dataset.recordId),registration=record?.documentRegistration;
        if(!registration?.claimId||!registration.documentId||typeof openClaimDocument!=='function')throw new Error('El expediente de documentos no está disponible.');
        await openClaimDocument(registration.claimId,registration.documentId);return;
      }
      else if(button.dataset.attachmentQuarantineAction==='load-intake'){
        await loadIntakeDrafts();feedback.textContent='Borradores locales cargados desde los fixtures de inbox. Ningún email se consultó.';feedback.className='smalltxt';feedback.setAttribute('role','status');renderList();return;
      }
      else if(button.dataset.attachmentQuarantineAction==='delete'){
        const record=(remoteMode?remoteState.items:listAttachmentQuarantineDemo(storage)).find(item=>item.id===button.dataset.recordId),suffix=record?.documentRegistration?.documentId?' La ficha metadata-only del expediente OCS se conservará.':' No se borrarán archivos porque no hay bytes.';
        if(!confirmAction(`¿Eliminar solo este registro ficticio de metadatos?${suffix}`))return;
        if(remoteMode)await persistRemoteTransition(button.dataset.recordId,{type:'delete'});else deleteAttachmentQuarantineDemo(button.dataset.recordId,storage);
      }
      feedback.textContent=remoteMode?'Estado guardado por el API local. Ningún archivo o servicio externo fue usado.':'Estado local de demostración actualizado. Ningún archivo o servicio externo fue usado.';feedback.className='smalltxt';feedback.setAttribute('role','status');renderList();
    }catch(error){feedback.textContent=error.message;feedback.className='error smalltxt';feedback.setAttribute('role','alert')}
  });
  renderList();container.append(section);if(remoteMode)void refreshRemote();return section;
}
