import {customColumnRequestKeys,exactColumnRecord,denseColumnArray,projectCustomColumnCatalog,projectCustomColumnValues} from './staff-record-custom-columns.js';
const invalid=()=>{throw Error('La proyección de columnas de claims no pasó la validación del cliente.');};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function projectClaimColumnPage(body,requested,projectPage){
 if(!exactColumnRecord(body,['items','nextCursor','customFieldColumns']))invalid();
 const keys=customColumnRequestKeys(requested),catalog=projectCustomColumnCatalog(body.customFieldColumns),rows=denseColumnArray(body.items,25);
 for(const row of rows){
  if(!exactColumnRecord(row,['id','clientId','clientName','claimNumber','propertyId','policyId','policyholderIds','lossType','lossDate','region','stage','status','assigneeMembershipId','version','createdAt','customFields'])||!Number.isSafeInteger(row.version)||row.version<1||!(row.assigneeMembershipId===null||uuid.test(row.assigneeMembershipId))||typeof row.createdAt!=='string'||!Number.isFinite(Date.parse(row.createdAt))||row.customFields===null)invalid();
 }
 const page=projectPage(body);
 // List records intentionally remain versionless. Editing requires a fresh summary.
 return Object.freeze({...page,customFieldColumns:catalog,items:Object.freeze(page.items.map((item,i)=>Object.freeze({...item,customFields:projectCustomColumnValues(rows[i].customFields,catalog,keys)})))});
}
