import { validateStaffClientView } from '../packages/ocs-domain/src/staff-client-views.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid=()=>{throw new Error('La vista de clientes no pasó la validación del cliente.');};
const validId=value=>typeof value==='string'&&UUID.test(value);
const exact=(value,keys)=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value))&&Reflect.ownKeys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key)&&Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value')));
function instant(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)||!Number.isFinite(Date.parse(value)))return false;
 return new Date(value.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)===value.slice(0,10);
}
export function personalClientViewId(value){if(!validId(value))throw new TypeError('A valid personal Client view ID is required.');return value.toLowerCase();}
export function personalClientViewKey(value){if(typeof value!=='string'||value.length<16||value.length>128||/[\u0000-\u001f\u007f]/.test(value))throw new TypeError('A valid personal Client view creation or mutation key is required.');return value;}
export function personalClientViewVersion(value){if(!Number.isSafeInteger(value)||value<1)throw new TypeError('A current personal Client view version is required.');return value;}
export function projectPersonalClientView(value,expectedId=null,minimumVersion=1){
 if(!exact(value,['id','name','configuration','version','createdAt','updatedAt'])||!validId(value.id)||(expectedId!==null&&value.id.toLowerCase()!==personalClientViewId(expectedId))||!Number.isSafeInteger(value.version)||value.version<1||value.version<minimumVersion||!instant(value.createdAt)||!instant(value.updatedAt))invalid();
 let input;try{input=validateStaffClientView({name:value.name,configuration:value.configuration});}catch{invalid();}
 return Object.freeze({id:value.id.toLowerCase(),...input,version:value.version,createdAt:value.createdAt,updatedAt:value.updatedAt});
}
export function projectPersonalClientViewPage(value){
 if(!exact(value,['items'])||!Array.isArray(value.items)||value.items.length>100||Reflect.ownKeys(value.items).length!==value.items.length+1)invalid();
 const items=Array.from({length:value.items.length},(_,index)=>{const descriptor=Object.getOwnPropertyDescriptor(value.items,String(index));if(!descriptor||!Object.hasOwn(descriptor,'value'))invalid();return projectPersonalClientView(descriptor.value);});
 if(new Set(items.map(item=>item.id)).size!==items.length)invalid();
 return Object.freeze({items:Object.freeze(items)});
}
export function projectPersonalClientViewDeletion(value,expectedId,previousVersion){
 if(!exact(value,['id','status','version'])||!validId(value.id)||value.id.toLowerCase()!==personalClientViewId(expectedId)||value.status!=='deleted'||!Number.isSafeInteger(value.version)||value.version<=personalClientViewVersion(previousVersion))invalid();
 return Object.freeze({id:value.id.toLowerCase(),status:'deleted',version:value.version});
}
export function projectPersonalClientViewCreationIntent(value){
 if(!exact(value,['state','viewId'])||!['unknown','created','deleted','cancelled'].includes(value.state)||(value.state==='created'?!validId(value.viewId):value.viewId!==null))invalid();
 return Object.freeze({state:value.state,viewId:value.viewId===null?null:value.viewId.toLowerCase()});
}
