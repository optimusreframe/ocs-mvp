import {sharedEntity,sharedId,sharedKey,sharedVersion,sharedPublicationInput,sharedContentInput,sharedGrantInput,sharedPageQuery,projectSharedView,projectSharedGrant,projectSharedRecipient,projectSharedPage,projectSharedDeletion,projectSharedIntent,sharedViewInvalid} from './staff-shared-view-record.js';
export function createStaffSharedViews({agencyId,entityType,fetchImpl=globalThis.fetch}={}){
 const agency=sharedId(agencyId),entity=sharedEntity(entityType);if(typeof fetchImpl!=='function')throw new TypeError('A shared view transport is required.');const root='/v1/shared-'+entity+'-views';
 async function request(path,{method='GET',key,version,body,project,etag=false,successStatus=200}={}){
  const headers={accept:'application/json','x-ocs-agency-id':agency};if(key!==undefined)headers['idempotency-key']=sharedKey(key);if(version!==undefined)headers['if-match']=`"${sharedVersion(version)}"`;const options={method,credentials:'same-origin',cache:'no-store',redirect:'error',headers};if(body!==undefined){headers['content-type']='application/json';options.body=JSON.stringify(body)}
  let response;try{response=await fetchImpl(path,options)}catch{throw Object.assign(new Error('No se pudo confirmar la operación de la vista compartida.'),{code:'SHARED_VIEW_NETWORK_UNCONFIRMED'})}
  if(!response||!Number.isInteger(response.status)||response.status<100||response.status>599||typeof response.ok!=='boolean'||response.ok!==(response.status>=200&&response.status<300))sharedViewInvalid();
  if(!response.ok){const label=entity==='claim'?'claims':'clientes',message=response.status===401?'La sesión ya no está disponible.':response.status===403?`Tu rol no puede consultar o cambiar vistas compartidas de ${label}.`:response.status===404?'La vista o concesión ya no está disponible para tu rol.':response.status===412?'La versión cambió; vuelve a leer antes de continuar.':response.status===409?'La operación está en conflicto; comprueba su estado antes de continuar.':`No se pudo completar la operación compartida (HTTP ${response.status}).`;throw Object.assign(new Error(message),{status:response.status})}
  if(response.status!==successStatus)sharedViewInvalid();
  let value;try{value=await response.json()}catch{sharedViewInvalid()}let out;try{out=project(value);if(etag&&response.headers?.get?.('etag')!==`"${out.version}"`)sharedViewInvalid()}catch{sharedViewInvalid()}return out;
 }
 const keyOptions=key=>({key:sharedKey(key)}),viewPath=id=>root+'/'+sharedId(id),grantPath=id=>viewPath(id)+'/grants';
 return Object.freeze({
  entityType:entity,
  async list(options={}){const query=sharedPageQuery(options,true),access=options.audience??'received',maximum=options.limit??25;return request(root+query,{project:v=>projectSharedPage(v,row=>projectSharedView(row,entity,{access:access==='owned'?'owner':'recipient'}),{maximum})})},
  async read(viewId){const id=sharedId(viewId);return request(viewPath(id),{project:v=>projectSharedView(v,entity,{id}),etag:true})},
  async publish(fields,key){const body=sharedPublicationInput(entity,fields),opts=keyOptions(key);return request(root,{method:'POST',successStatus:201,...opts,body,project:v=>projectSharedView(v,entity,{access:'owner'}),etag:true})},
  async update(viewId,version,fields,key){const id=sharedId(viewId),expected=sharedVersion(version),body=sharedContentInput(entity,fields),opts=keyOptions(key);return request(viewPath(id),{method:'PATCH',...opts,version:expected,body,project:v=>projectSharedView(v,entity,{id,minimumVersion:expected+1,access:'owner'}),etag:true})},
  async remove(viewId,version,key){const id=sharedId(viewId),expected=sharedVersion(version),opts=keyOptions(key);return request(viewPath(id),{method:'DELETE',...opts,version:expected,project:v=>projectSharedDeletion(v,id,expected),etag:true})},
  async recipients(options={}){const query=sharedPageQuery(options),maximum=options.limit??25;return request(root+'/recipients'+query,{project:v=>projectSharedPage(v,projectSharedRecipient,{identityKey:'membershipId',maximum})})},
  async grants(viewId,options={}){const id=sharedId(viewId),query=sharedPageQuery(options),maximum=options.limit??25;return request(grantPath(id)+query,{project:v=>projectSharedPage(v,row=>projectSharedGrant(row,{viewId:id}),{maximum})})},
  async createGrant(viewId,version,fields,key){const id=sharedId(viewId),expected=sharedVersion(version),body=sharedGrantInput(fields),opts=keyOptions(key);return request(grantPath(id),{method:'POST',successStatus:201,...opts,version:expected,body,project:v=>projectSharedGrant(v,{viewId:id}),etag:true})},
  async revokeGrant(viewId,grantId,version,key){const id=sharedId(viewId),grant=sharedId(grantId),expected=sharedVersion(version),opts=keyOptions(key);return request(grantPath(id)+'/'+grant,{method:'DELETE',...opts,version:expected,project:v=>projectSharedGrant(v,{viewId:id,id:grant,minimumVersion:expected,status:'revoked'}),etag:true})},
  async readCreationIntent(key){return request(root+'/creation-intent',{...keyOptions(key),project:projectSharedIntent})},
  async cancelCreationIntent(key){return request(root+'/creation-intent/cancel',{method:'POST',...keyOptions(key),body:{},project:projectSharedIntent})},
  async readGrantCreationIntent(viewId,key){return request(grantPath(viewId)+'/creation-intent',{...keyOptions(key),project:v=>projectSharedIntent(v,{grant:true})})},
  async cancelGrantCreationIntent(viewId,key){return request(grantPath(viewId)+'/creation-intent/cancel',{method:'POST',...keyOptions(key),body:{},project:v=>projectSharedIntent(v,{grant:true})})},
 });
}
