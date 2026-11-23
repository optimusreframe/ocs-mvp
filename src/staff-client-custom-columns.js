import {customColumnRequestKeys,exactColumnRecord,denseColumnArray,projectCustomColumnCatalog,projectCustomColumnValues} from './staff-record-custom-columns.js';
const invalid=()=>{throw Error('La proyección de columnas no pasó la validación del cliente.');};
export function clientColumnRequestKeys(value){try{return customColumnRequestKeys(value)}catch{throw TypeError('Client custom column keys are invalid.')}}
export const projectClientColumnCatalog=projectCustomColumnCatalog;
export const projectClientColumnValues=projectCustomColumnValues;
export function projectClientColumnPage(body,requested,projectPage){
 if(!exactColumnRecord(body,['items','nextCursor','customFieldColumns']))invalid();const keys=clientColumnRequestKeys(requested),catalog=projectClientColumnCatalog(body.customFieldColumns),rows=denseColumnArray(body.items,100);
 if(rows.some(row=>!exactColumnRecord(row,['id','displayName','email','phone','status','version','createdAt','customFields'])))invalid();
 const page=projectPage(body);return Object.freeze({...page,customFieldColumns:catalog,items:Object.freeze(page.items.map((item,i)=>Object.freeze({...item,customFields:projectClientColumnValues(rows[i].customFields,catalog,keys)})))});
}
