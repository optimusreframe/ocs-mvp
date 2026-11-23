import { validateStaffClaimView } from '../packages/ocs-domain/src/staff-claim-views.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid=()=>{throw new Error('La vista de claims no pasó la validación del cliente.');};
const exact=(value,keys)=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(','));
function instant(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)||!Number.isFinite(Date.parse(value)))return false;
 return new Date(value.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)===value.slice(0,10);
}
export function personalClaimViewId(value){if(typeof value!=='string'||!UUID.test(value))throw new TypeError('A valid personal Claim view ID is required.');return value.toLowerCase();}
export function personalClaimViewKey(value){if(typeof value!=='string'||value.length<16||value.length>128)throw new TypeError('A valid personal Claim view creation or mutation key is required.');return value;}
export function personalClaimViewVersion(value){if(!Number.isSafeInteger(value)||value<1)throw new TypeError('A current personal Claim view version is required.');return value;}
export function projectPersonalClaimView(value,expectedId=null){
 if(!exact(value,['id','name','configuration','version','createdAt','updatedAt'])||!UUID.test(value.id??'')||(expectedId!==null&&value.id.toLowerCase()!==personalClaimViewId(expectedId))||!Number.isSafeInteger(value.version)||value.version<1||!instant(value.createdAt)||!instant(value.updatedAt))invalid();
 let input;try{input=validateStaffClaimView({name:value.name,configuration:value.configuration});}catch{invalid();}
 return Object.freeze({id:value.id.toLowerCase(),...input,version:value.version,createdAt:value.createdAt,updatedAt:value.updatedAt});
}
export function projectPersonalClaimViewPage(value){
 if(!exact(value,['items'])||!Array.isArray(value.items)||value.items.length>100||Object.keys(value.items).length!==value.items.length)invalid();
 const items=value.items.map(item=>projectPersonalClaimView(item));if(new Set(items.map(item=>item.id)).size!==items.length)invalid();
 return Object.freeze({items:Object.freeze(items)});
}
export function projectPersonalClaimViewDeletion(value,expectedId){
 if(!exact(value,['id','status','version'])||!UUID.test(value.id??'')||value.id.toLowerCase()!==personalClaimViewId(expectedId)||value.status!=='deleted'||!Number.isSafeInteger(value.version)||value.version<1)invalid();
 return Object.freeze({id:value.id.toLowerCase(),status:'deleted',version:value.version});
}
export function projectPersonalClaimViewCreationIntent(value){
 if(!exact(value,['state','viewId'])||!['unknown','created','deleted','cancelled'].includes(value.state)||(value.state==='created'?!UUID.test(value.viewId??''):value.viewId!==null))invalid();
 return Object.freeze({state:value.state,viewId:value.viewId===null?null:value.viewId.toLowerCase()});
}
