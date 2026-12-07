import {mortgageVisibilityAllows} from '../packages/ocs-domain/src/mortgage-access.js';
import {appendNoteSourceFields,calendarSourceFields} from './staff-source-read-fields.js';
import {renderStaffEntryClaimSummary} from './staff-entry-claim-summary.js';
const denied=()=>Object.assign(Error('Client source unavailable.'),{status:403});
export function clientContextLabel(value,t){
  return ({internal:t('Interno','Internal'),restricted:t('Restringido','Restricted'),customer_shareable:t('Compartible con el cliente','Customer shareable'),
    success:t('Éxito','Success'),failure:t('Fallido','Failed'),denied:t('Denegado','Denied'),policy_source:t('Fuente de póliza','Policy source'),
    mortgage_statement:t('Estado hipotecario','Mortgage statement')})[value]??value;
}
const kinds={documents:'document',notes:'claim_note'};
const required={document:'documents.read',claim_note:'notes.read',calendar_event:'calendar.read',task:'tasks.read',claim:'claims.read'};
const d13=(r,c)=>!['mortgage_statement','policy_source'].includes(r.documentType)||mortgageVisibilityAllows(c.role,c.accessPolicy?.mortgageVisibility);
export function clientContextRowAllowed(target,row,caps){
  if(target==='tasks')return row.claimId===null;
  if(target==='documents')return d13(row,caps)&&(row.classification!=='restricted'||caps.role==='agency_admin'||caps.accessPolicy?.documentAccess==='all');
  if(target==='notes')return Boolean(row.claimId)&&(row.classification!=='restricted'||caps.role==='agency_admin'||caps.accessPolicy?.noteAccess==='all');
  if(target==='activity')return Boolean(row.claimId);
  return true;
}
export function clientSourceAvailable(target,row,caps){
  const kind=kinds[target]??row.objectType,c=caps.capabilities;
  if(!c.includes('clients.read')||!c.includes(required[kind])||target==='activity'&&!c.includes('activity.read')||!clientContextRowAllowed(target,row,caps))return false;
  if(!row.claimId)return target==='documents'&&row.documentType==='policy_source';
  return c.includes('claims.read')&&(kind!=='claim'||row.objectId===row.claimId);
}
export function openClientContextSource({id,target,row,run,el,t,button,parentRead,back}){
  const sourceId=target==='activity'?row.objectId:row.id,kind=kinds[target]??row.objectType;
  return run('client-source',async(api,{caps},guard)=>{
    if(!clientSourceAvailable(target,row,caps))throw denied();
    async function readSource(){
      if(kind==='claim')return api.read(row.claimId,id);
      if(kind==='document')return row.claimId?api.readClaimDocument(row.claimId,sourceId):
        api.readPolicyDocument(id,sourceId,()=>{try{guard();return true;}catch{return false;}});
      if(kind==='claim_note')return api.readNote(row.claimId,sourceId);
      if(kind==='calendar_event')return api.readCalendarEvent(row.claimId,sourceId);
      return api.readTask(sourceId);
    }
    let record=await readSource();guard();
    let timeZone;
    if(kind==='calendar_event'){
      const calendar=await api.calendar();guard();({timeZone}=await calendar.context('events'));guard();
    }
    if(record.id!==sourceId||kind!=='claim'&&record.claimId!==row.claimId||kind==='claim'&&record.clientId!==id||
      kind==='document'&&(record.clientId!==undefined&&record.clientId!==id||!row.claimId&&record.documentType!=='policy_source'||!clientContextRowAllowed('documents',record,caps))||
      kind==='task'&&record.clientId!==null||kind==='claim_note'&&!clientContextRowAllowed('notes',record,caps))throw denied();
    if(row.claimId){
      const claim=await api.read(row.claimId,id);guard();if(claim.id!==row.claimId||claim.clientId!==id)throw denied();
      if(kind==='claim')record=claim;
    }
    await parentRead(api,id,guard);
    if(kind!=='claim'){
      // A source can be reclassified or reassigned without changing its
      // client's version or this member's capability set.
      const fresh=await readSource();guard();
      if(['id','claimId','clientId','propertyId','policyId','documentType','classification','visibilityRevision','version'].some(k=>record[k]!==fresh[k]))throw denied();
      record=fresh;
    }
    return {record,timeZone};
  },(where,{record,timeZone})=>{
    const s=el('section');s.dataset.staffDirectorySourceDetail=record.id;
    const h=el('h3',record.fileName??record.title??record.claimNumber??record.id);h.tabIndex=-1;s.append(h);
    const lang=t('es','en'),text=(tag,en,es)=>el(tag,t(es,en)),localize=(node,fn)=>{node.textContent=fn(lang);return node;};
    if(kind==='claim_note')appendNoteSourceFields({section:s,row:record,el,text,localize});
    else if(kind==='calendar_event'){
      const formatDate=value=>new Intl.DateTimeFormat(lang,{timeZone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
      s.append(calendarSourceFields({row:record,el,text,localize,formatDate}),el('p',timeZone));
    }else if(kind==='claim')s.append(renderStaffEntryClaimSummary(where.ownerDocument,record,record.claimNumber,t).list);
    else{
      const dl=el('dl');
      const labels={metadata_only:t('Solo metadatos','Metadata only'),available_internal:t('Disponible internamente','Available internally'),quarantined:t('En cuarentena','Quarantined'),
        internal:t('Interno','Internal'),restricted:t('Restringido','Restricted'),customer_shareable:t('Compartible con el cliente','Customer shareable'),archived:t('Archivado','Archived'),
        open:t('Abierta','Open'),in_progress:t('En curso','In progress'),done:t('Completada','Done'),blocked:t('Bloqueada','Blocked'),cancelled:t('Cancelada','Cancelled')};
      for(const [title,value] of [[t('Tipo de documento','Document type'),clientContextLabel(record.documentType,t)],[t('Clasificación','Classification'),labels[record.classification]],
        [t('Estado','Status'),labels[record.status]],[t('Formato','Media type'),record.mediaType],[t('Tamaño en bytes','Size in bytes'),record.byteSize],[t('Versión','Version'),record.version]])
        if(value!==undefined&&value!==null)dl.append(el('dt',title),el('dd',String(value)));
      s.append(dl);
    }
    s.append(button(t('Volver al cliente','Back to client'),'staffDirectoryBackContext',back));
    where.append(s);h.focus();
  },null,back,async e=>{if([403,404].includes(e.status)){void back();return true;}return false;});
}
