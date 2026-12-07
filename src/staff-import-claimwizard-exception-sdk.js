import {clientAssetId as uuid,closedAssetObject as closed} from './staff-client-asset-sdk.js';
import {receiptTimestamp} from './staff-import-claimwizard-resolution-sdk.js';

const version=n=>Number.isInteger(n)&&n>0&&n<=2147483647;
const ordinal=n=>version(n)&&n<=100;
export const exceptionClassification=status=>status==='invalid'||status==='conflict';
const cut=['snapshotGeneration','checkpointVersion','mappingVersion'],details=['classification',...cut,'recordedBy','recordedAt'];
const invalid=()=>TypeError('Invalid ClaimWizard row exception.');
function base(id){if(!uuid(id))throw invalid();return '/v1/import-center/provider-sync-proposals/'+id;}
function rowPath(id,n){if(!ordinal(n))throw invalid();return base(id)+'/rows/'+n+'/exception';}
function project(row,id,n){
  if(!closed(row,['proposalId','rowNumber','state',...details])||row.proposalId!==id||!ordinal(n)||row.rowNumber!==n)throw invalid();
  if(row.state==='unrecorded'){if(details.some(k=>row[k]!==null))throw invalid();}
  else if(row.state!=='recorded'||!exceptionClassification(row.classification)||!cut.every(k=>version(row[k]))||!uuid(row.recordedBy)||!receiptTimestamp(row.recordedAt))throw invalid();
  return Object.freeze({...row});
}
export function claimWizardExceptionMethods({read,writeException,request}){
  return {
    async readRowException(id,n,{signal}={}){
      const path=rowPath(id,n);return request(async s=>project(await read(path,s),id,n),signal);
    },
    async recordRowException(id,n,values,{signal}={}){
      const path=rowPath(id,n);
      if(typeof writeException!=='function'||!closed(values,['classification',...cut])||!exceptionClassification(values.classification)||!cut.every(k=>version(values[k])))throw invalid();
      const body=Object.freeze({...values});
      return request(async s=>{
        const value=project(await writeException(path,body,s),id,n);
        if(value.state!=='recorded'||Object.keys(body).some(k=>value[k]!==body[k]))throw invalid();
        return value;
      },signal);
    },
    async readRowExceptions(id,{signal}={}){
      const path=base(id)+'/exceptions';
      return request(async s=>{
        const v=await read(path,s);
        if(!closed(v,['proposalId','items'])||v.proposalId!==id||!Array.isArray(v.items)||v.items.length>100)throw invalid();
        let last=0;
        const items=Array.from(v.items,row=>{
          const value=project(row,id,row?.rowNumber);
          if(value.state!=='recorded'||value.rowNumber<=last)throw invalid();
          last=value.rowNumber;return value;
        });
        return Object.freeze({proposalId:id,items:Object.freeze(items)});
      },signal);
    }
  };
}
