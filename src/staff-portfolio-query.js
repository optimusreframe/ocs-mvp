import {STAFF_CLAIM_VIEW_COLUMNS,staffClaimViewCustomKeys} from '../packages/ocs-domain/src/staff-claim-views.js';
export function staffPortfolioCustomKeys(context){return staffClaimViewCustomKeys({schemaVersion:2,q:'',status:'',sort:'updated_desc',clientId:null,columns:context.staffClaimsColumns??STAFF_CLAIM_VIEW_COLUMNS});}
export async function readStaffPortfolioPage(context,client,filters){
 if(typeof client.listWithCustomFields!=='function')return client.list(filters);
 const keys=staffPortfolioCustomKeys(context),clientId=filters.clientId??context.staffClaimsClientFilter??null;
 const page=await client.listWithCustomFields({...filters,...(clientId?{clientId}:{})},keys);
 if(JSON.stringify(keys)!==JSON.stringify(staffPortfolioCustomKeys(context))||clientId!==(context.staffClaimsClientFilter??null))throw Error('La selección de la cartera cambió. Actualiza la lectura.');
 return page;
}
