const quarantineCollection='/v1/agency/email-attachment-quarantines';
const quarantineStatuses=new Set(['quarantine_pending_simulation','scanner_clean_simulated','scanner_rejected_simulated','classification_draft','classification_approved_local','classification_rejected_local','deleted_local']);
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createAttachmentQuarantineApi({request,assertAdmin,makeIdempotencyKey=()=>globalThis.crypto.randomUUID()}={}){
  if(typeof request!=='function'||typeof assertAdmin!=='function')throw new TypeError('The local quarantine API requires a request adapter and an Admin gate.');
  return Object.freeze({
    async list(cursor=null,{status=null,ids=null}={}){
      assertAdmin();
      if(status!==null&&!quarantineStatuses.has(status))throw new TypeError('El filtro de estado de cuarentena no es válido.');
      if(ids!==null&&(!Array.isArray(ids)||ids.length<1||ids.length>100||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!uuidPattern.test(id))))throw new TypeError('Los IDs de cuarentena deben ser UUID únicos, entre 1 y 100.');
      if(ids!==null&&status!=='deleted_local')throw new TypeError('El filtro por IDs solo se admite para reconciliar tombstones.');
      if(ids!==null&&cursor)throw new TypeError('La reconciliación por IDs no usa cursor.');
      const query=new URLSearchParams({limit:ids?'100':'25'});if(cursor)query.set('cursor',cursor);if(status)query.set('status',status);if(ids)query.set('ids',ids.join(','));
      const result=await request(`${quarantineCollection}?${query}`);
      const page=result?.body??result;
      if(!page||!Array.isArray(page.items)||!(page.nextCursor===null||typeof page.nextCursor==='string')||page.externalServices!==false)throw new Error('La API devolvió una página de cuarentena inválida.');
      return page;
    },
    async create(metadata,policy){
      assertAdmin();
      if(!policy||!Number.isSafeInteger(policy.version)||policy.version<1)throw new Error('Recarga la política local antes de crear la entrada.');
      const result=await request(quarantineCollection,{method:'POST',headers:{'content-type':'application/json','if-match':`"${policy.version}"`,'idempotency-key':makeIdempotencyKey('attachment-create')},body:JSON.stringify(metadata)});
      return result?.body??result;
    },
    async transition(record,command){
      assertAdmin();
      if(!record||typeof record.id!=='string'||!Number.isSafeInteger(record.version)||record.version<1)throw new Error('Actualiza el registro antes de aplicar una transición.');
      const result=await request(`${quarantineCollection}/${encodeURIComponent(record.id)}/transitions`,{method:'POST',headers:{'content-type':'application/json','if-match':`"${record.version}"`,'idempotency-key':makeIdempotencyKey('attachment-transition')},body:JSON.stringify(command)});
      return result?.body??result;
    },
  });
}
