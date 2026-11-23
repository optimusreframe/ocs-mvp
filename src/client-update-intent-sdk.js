import {closedTaskWriteObject as closed} from './task-write-intent-sdk.js';
export {closedTaskWriteObject as closedClientUpdateObject} from './task-write-intent-sdk.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function clientUpdateIdentity(clientId,input){
 if(typeof clientId!=='string'||!uuid.test(clientId)||!closed(input,['version'])||!Number.isSafeInteger(input.version)||input.version<1||input.version>2147483647)throw TypeError('A fixed Client update identity is required.');
 return Object.freeze({clientId:clientId.toLowerCase(),version:input.version});
}
const failure=(code,status=0)=>Object.assign(Error('Client update recovery could not be verified.'),{code,status});
export async function clientUpdateIntentRequest(fetchImpl,agencyId,clientId,input,key,current=()=>true,cancel=false){
 const identity=clientUpdateIdentity(clientId,input);
 if(typeof fetchImpl!=='function'||typeof agencyId!=='string'||!uuid.test(agencyId)||typeof key!=='string'||key.length<16||key.length>128||key.trim()!==key||/[\x00-\x1f\x7f]/.test(key)||typeof current!=='function'||typeof cancel!=='boolean')throw TypeError('Invalid Client update recovery request.');
 const check=()=>{if(!current())throw failure('CLIENT_UPDATE_CONTEXT_CHANGED',409)};check();
 const headers={accept:'application/json','x-ocs-agency-id':agencyId.toLowerCase(),'idempotency-key':key};if(cancel)headers['content-type']='application/json';
 const path='/v1/clients/'+identity.clientId+'/update-intent'+(cancel?'/cancel':'?'+new URLSearchParams({version:String(identity.version)}));
 let response;try{response=await fetchImpl(path,{method:cancel?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers,...(cancel?{body:JSON.stringify({version:identity.version})}:{})})}catch{check();throw failure('CLIENT_UPDATE_NETWORK_UNAVAILABLE')}
 check();if(response?.status!==200||response.ok!==true)throw failure('CLIENT_UPDATE_REQUEST_FAILED',Number.isInteger(response?.status)&&response.status>=400&&response.status<=599?response.status:0);
 if(response.headers?.get?.('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw failure('CLIENT_UPDATE_RESPONSE_INVALID');
 let body;try{body=await response.json()}catch{check();throw failure('CLIENT_UPDATE_RESPONSE_INVALID')}check();
 if(!closed(body,['clientId','version','state'])||body.clientId!==identity.clientId||body.version!==identity.version||!(cancel?['committed','cancelled']:['unknown','legacy','committed','cancelled']).includes(body.state))throw failure('CLIENT_UPDATE_RESPONSE_INVALID');
 return Object.freeze({...identity,state:body.state});
}
