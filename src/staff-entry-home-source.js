import {mortgageVisibilityAllows} from '../packages/ocs-domain/src/mortgage-access.js';
import {captureStaffHomeClaimFocus} from './staff-home-claim-focus.js';

import {appendNoteSourceFields,appendPortalRequestSourceFields,calendarSourceFields} from './staff-source-read-fields.js';

const sourceTypes=Object.freeze({
  document:{cap:'documents.read',prefix:'document',label:['documento','document']},
  portal_request:{cap:'portal_requests.read',prefix:'portalRequest',headingSelector:'[data-portal-request-source-heading]',label:['solicitud de Portal','Portal request']},
  claim_note:{cap:'notes.read',prefix:'note',label:['nota','note']},
  calendar_event:{cap:'calendar.read',prefix:'calendar',label:['evento','event']},
});
export const isHomeActivitySource=kind=>Object.hasOwn(sourceTypes,kind);
const changed=()=>Object.assign(Error('Activity source changed'),{status:409});
export function activitySourceAllowed(kind,caps){
  return isHomeActivitySource(kind)&&['claims.read','activity.read',sourceTypes[kind].cap].every(key=>caps.includes(key));
}
export async function readHomeActivitySource(client,ref,caps){
  if(!activitySourceAllowed(ref.kind,caps.capabilities))throw Object.assign(Error('Activity source unavailable'),{status:403});
  if(ref.kind==='portal_request'){
    const row=await client.readPortalRequest(ref.claimId,ref.id);
    if(row.id!==ref.id||row.claimId!==ref.claimId)throw changed();
    return row;
  }
  if(ref.kind==='claim_note'){
    const row=await client.readNote(ref.claimId,ref.id);
    if(row.id!==ref.id||row.claimId!==ref.claimId||row.classification==='restricted'&&caps.role!=='agency_admin'&&caps.accessPolicy?.noteAccess!=='all')throw changed();
    return row;
  }
  if(ref.kind==='calendar_event'){
    const row=await client.readCalendarEvent(ref.claimId,ref.id);
    if(row.id!==ref.id||row.claimId!==ref.claimId)throw changed();
    return row;
  }
  const record=await client.readClaimDocument(ref.claimId,ref.id);
  if(record.id!==ref.id||record.claimId!==ref.claimId||
    record.classification==='restricted'&&caps.accessPolicy?.documentAccess!=='all'||
    ['mortgage_statement','policy_source'].includes(record.documentType)&&!mortgageVisibilityAllows(caps.role,caps.accessPolicy?.mortgageVisibility))throw changed();
  return record;
}
export function mountStaffEntryActivitySource({target,client,claimId,clientId,source,authorized,current,t,onSessionExpired,onSourceLost}){
  const doc=target.ownerDocument,el=(tag,value)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
  const labels={metadata_only:t('Solo metadatos','Metadata only'),quarantined:t('En cuarentena','Quarantined'),
    available_internal:t('Disponible internamente','Available internally'),archived:t('Archivado','Archived'),internal:t('Interno','Internal'),
    customer_shareable:t('Compartible con el cliente','Customer shareable'),restricted:t('Restringido','Restricted'),customer:t('Cliente','Customer'),
    not_uploaded:t('Sin cargar','Not uploaded'),pending:t('Pendiente','Pending'),clean:t('Limpio','Clean'),rejected:t('Rechazado','Rejected')};
  const type=sourceTypes[source.kind],root=el('section');root.dataset.staffActivitySource=source.kind;
  if(source.kind==='document')root.dataset.staffClaimDocuments='';target.append(root);
  let epoch=0,disposed=false,focus=null;
  const scope=async()=>{
    if(source.claimId!==claimId)throw changed();
    const caps=await client.readCapabilitiesSnapshot();
    if(!authorized(caps)||!activitySourceAllowed(source.kind,caps.capabilities))throw changed();
    return caps;
  };
  function button(label,fn){const b=el('button',label);b.type='button';b.dataset.staffHomeSourceRefresh='';
    b.addEventListener('click',()=>{if(current()&&root.contains(b))void fn();});return b;}
  async function read(){
    const token=++epoch,active=()=>current()&&!disposed&&token===epoch&&root.isConnected;
    focus?.cancel();focus=captureStaffHomeClaimFocus(doc,{selector:type.headingSelector??'[data-'+type.prefix+'-source-heading]'});
    const notice=el('p',t('Consultando '+type.label[0]+'…','Reading '+type.label[1]+'…'));notice.setAttribute('role','status');root.replaceChildren(notice);root.setAttribute('aria-busy','true');
    try{
      const caps=await scope();if(!active())return;
      const before=await client.read(claimId,clientId);if(!active())return;
      if(before.id!==claimId||before.clientId!==clientId)throw changed();
      const record=await readHomeActivitySource(client,source,caps);if(!active())return;
      let timeZone;
      if(source.kind==='calendar_event'){
        const calendar=await client.calendar();if(!active())return;
        ({timeZone}=await calendar.context('events'));if(!active())return;
      }
      const after=await client.read(claimId,clientId);if(!active())return;
      if(after.id!==claimId||after.clientId!==clientId||before.version!==after.version)throw changed();
      await scope();if(!active())return;
      const heading=el('h4',source.kind==='document'?record.fileName:record.title);
      heading.dataset[type.prefix+'SourceHeading']='';heading.dataset[type.prefix+'SourceId']=record.id;heading.tabIndex=-1;
      const refresh=button(t('Actualizar','Refresh'),read);
      if(source.kind!=='document'){
        const lang=doc.documentElement.lang,localize=(node,fn)=>{node.textContent=fn(lang);return node;},text=(tag,en,es)=>el(tag,t(es,en));
        root.replaceChildren(heading);
        if(source.kind==='claim_note')appendNoteSourceFields({section:root,row:record,el,text,localize});
        else if(source.kind==='portal_request')appendPortalRequestSourceFields({section:root,row:record,el,text,localize});
        else{
          const formatDate=(value,language)=>new Intl.DateTimeFormat(language==='en'?'en-US':'es-US',{timeZone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
          root.append(calendarSourceFields({row:record,el,text,localize,formatDate}),el('p',t('Zona horaria','Time zone')+' · '+timeZone));
        }
        root.append(refresh);focus.finish(active,root);return;
      }
      const dl=el('dl'),field=(name,value)=>{if(value!==null&&value!==undefined)dl.append(el('dt',name),el('dd',String(value)));};
      field(t('Tipo','Type'),record.documentType);field(t('Estado','Status'),labels[record.status]);field(t('Clasificación','Classification'),labels[record.classification]);
      field(t('Formato','Media type'),record.mediaType);field(t('Tamaño en bytes','Size in bytes'),record.byteSize);
      field(t('Estado del análisis','Scan status'),labels[record.scanStatus]);field(t('Versión','Version'),record.version);
      if(caps.capabilities.includes('documents.publish')){field(t('Visibilidad','Visibility'),labels[record.visibility]);field(t('Titular','Policyholder'),record.policyholderId);}
      root.replaceChildren(heading,dl,button(t('Actualizar documento','Refresh document'),read));focus.finish(active,root);
    }catch(e){
      if(!active())return;
      if(e.status===401){onSessionExpired();return;}
      if([403,404,409].includes(e.status)){onSourceLost();return;}
      notice.textContent=t('No se pudo consultar la fuente.','The source could not be read.');notice.setAttribute('role','alert');
      root.replaceChildren(notice,button(t('Volver a consultar','Retry'),read));
    }finally{if(active()){root.setAttribute('aria-busy','false');focus?.cancel();}}
  }
  void read();return {dispose(){disposed=true;epoch++;focus?.cancel();root.remove();}};
}
