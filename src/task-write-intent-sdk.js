// Correlation only. A result never grants Task access or authorizes another command.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function closedTaskWriteObject(value,keys,{optional=[]}={}){
 if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))return false;
 const own=Reflect.ownKeys(value);return keys.every(k=>Object.hasOwn(value,k))&&own.every(k=>typeof k==='string'&&[...keys,...optional].includes(k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(value,k),'value')&&Object.getOwnPropertyDescriptor(value,k).enumerable);
}
export function taskWriteIdentity(taskId,input){
 if(typeof taskId!=='string'||!uuid.test(taskId)||!closedTaskWriteObject(input,['kind','version'],{optional:['itemId']}))throw TypeError('Invalid Task command recovery identity.');
 const {kind,version,itemId=null}=input;
 if(!['update','reopen','checklist-update'].includes(kind)||!Number.isSafeInteger(version)||version<1||version>2147483647||(kind==='checklist-update'?typeof itemId!=='string'||!uuid.test(itemId):itemId!==null))throw TypeError('Invalid Task command recovery identity.');
 return Object.freeze({taskId:taskId.toLowerCase(),kind,version,itemId:itemId===null?null:itemId.toLowerCase()});
}
const error=(code,status=0)=>Object.assign(Error('Task command recovery could not be verified.'),{code,status});
export async function taskWriteIntentRequest(fetchImpl,agencyId,taskId,input,key,current=()=>true,cancel=false){
 const identity=taskWriteIdentity(taskId,input);
 if(typeof fetchImpl!=='function'||typeof agencyId!=='string'||!uuid.test(agencyId)||typeof current!=='function'||typeof key!=='string'||key.length<16||key.length>128||key.trim()!==key||/[\x00-\x1f\x7f]/.test(key)||typeof cancel!=='boolean')throw TypeError('Invalid Task command recovery request.');
 const check=()=>{if(!current())throw error('TASK_WRITE_CONTEXT_CHANGED',409)};check();
 const path='/v1/tasks/'+identity.taskId+'/write-intent',query=new URLSearchParams({kind:identity.kind,version:String(identity.version)});if(identity.itemId!==null)query.set('itemId',identity.itemId);
 const headers={accept:'application/json','x-ocs-agency-id':agencyId,'idempotency-key':key};if(cancel)headers['content-type']='application/json';
 let response;try{response=await fetchImpl(path+(cancel?'/cancel':'?'+query),{method:cancel?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers,...(cancel?{body:JSON.stringify({kind:identity.kind,version:identity.version,itemId:identity.itemId})}:{})})}catch{check();throw error('TASK_WRITE_NETWORK_UNAVAILABLE')}
 check();if(response?.status!==200||response.ok!==true)throw error('TASK_WRITE_REQUEST_FAILED',Number.isInteger(response?.status)&&response.status>=400&&response.status<=599?response.status:0);
 if(response.headers?.get?.('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw error('TASK_WRITE_RESPONSE_INVALID');
 let body;try{body=await response.json()}catch{check();throw error('TASK_WRITE_RESPONSE_INVALID')}check();
 if(!closedTaskWriteObject(body,['taskId','kind','itemId','version','state','recordId'])||Object.entries(identity).some(([k,v])=>body[k]!==v)||!['unknown','legacy','committed','cancelled'].includes(body.state)||(body.state==='committed'?body.recordId!==(identity.kind==='checklist-update'?identity.itemId:identity.taskId):body.recordId!==null))throw error('TASK_WRITE_RESPONSE_INVALID');
 return Object.freeze({...identity,state:body.state,recordId:body.recordId});
}
