import {fail} from './errors.js';
import {validateStaffClaimView} from './staff-claim-views.js';
import {validateStaffClientView} from './staff-client-views.js';
const invalid=()=>fail('VALIDATION_ERROR','Shared view configuration is invalid.',422);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function exact(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value))||Reflect.ownKeys(value).length!==keys.length||!keys.every(key=>Object.hasOwn(value,key)&&Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value')))invalid();}
// Publication is explicit configuration, not a snapshot of authorized results.
// Recipients must still be resolved and authorized in the current agency by SQL.
export function validateStaffSharedView(input){
 exact(input,['entityType','name','configuration','recipientMembershipIds']);
 if(!['claim','client'].includes(input.entityType))invalid();
 const recipientIds=input.recipientMembershipIds;
 if(!Array.isArray(recipientIds)||Object.getPrototypeOf(recipientIds)!==Array.prototype||recipientIds.length<1||recipientIds.length>25||Reflect.ownKeys(recipientIds).length!==recipientIds.length+1)invalid();
 const recipients=Array.from({length:recipientIds.length},(_,index)=>{const d=Object.getOwnPropertyDescriptor(recipientIds,String(index));if(!d||!Object.hasOwn(d,'value')||typeof d.value!=='string'||!uuid.test(d.value))invalid();return d.value.toLowerCase()});
 if(new Set(recipients).size!==recipients.length)invalid();
 const fields=(input.entityType==='claim'?validateStaffClaimView:validateStaffClientView)({name:input.name,configuration:input.configuration});
 return Object.freeze({entityType:input.entityType,...fields,recipientMembershipIds:Object.freeze(recipients.sort())});
}
