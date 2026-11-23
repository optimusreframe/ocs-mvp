import {projectStaffSignatureSigners} from './staff-signature-source-sdk.js';
import {closedAssetObject as assetClosed,clientAssetId as id} from './staff-client-asset-sdk.js';
import {approvalSourceMutationAllowed} from './approval-task-source.js';
const closed=(v,required,optional=[])=>assetClosed(v,required,optional)&&Reflect.ownKeys(v).every(k=>Object.getOwnPropertyDescriptor(v,k).enumerable);
const positive=v=>Number.isSafeInteger(v)&&v>=1&&v<=2147483647,text=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
const bad=()=>{throw TypeError('Internal signature packet could not be verified.');};
const sourceKeys=['documentId','documentVersion','documentSha256','documentLabel','signers'],commands=new WeakSet();
function copyData(v,depth=0,budget={n:0}){
 if(depth>8||++budget.n>500)bad();if(v===null||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||typeof v==='string'&&v.length<=5000)return v;
 if(Array.isArray(v)){if(Object.getPrototypeOf(v)!==Array.prototype||v.length>50||Reflect.ownKeys(v).length!==v.length+1)bad();return Object.freeze(Array.from({length:v.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!Object.hasOwn(d,'value')||!d.enumerable)bad();return copyData(d.value,depth+1,budget);}));}
 if(!closed(v,[],Reflect.ownKeys(v)))bad();return Object.freeze(Object.fromEntries(Object.keys(v).map(k=>[k,copyData(v[k],depth+1,budget)])));
}
export function projectStaffSignatureSource(preview){
 if(!preview||typeof preview!=='object')bad();
 // Check descriptors before reading: callers may pass a prepared in-memory DTO.
 for(const k of sourceKeys)if(!Object.hasOwn(preview,k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(preview,k),'value')||!Object.getOwnPropertyDescriptor(preview,k).enumerable)bad();
 if(!id(preview.documentId)||!positive(preview.documentVersion)||typeof preview.documentSha256!=='string'||!/^[a-f0-9]{64}$/.test(preview.documentSha256)||!text(preview.documentLabel,255))bad();
 const signers=projectStaffSignatureSigners(preview.signers);
 return Object.freeze({...Object.fromEntries(sourceKeys.slice(0,4).map(k=>[k,preview[k]])),signers:Object.freeze(signers)});
}
export function projectStaffSignaturePacket(row,{packetId=null,approvalId,claimId}={}){
 const keys=['id','approvalId','claimId','title',...sourceKeys,'status','version','preparedBy','preparedAt','approvalVersion','created','legalEffect','externalServices'];
 if(!id(approvalId)||!id(claimId)||packetId!==null&&!id(packetId)||!closed(row,keys)||!id(row.id)||packetId!==null&&row.id!==packetId||row.approvalId!==approvalId||row.claimId!==claimId||!text(row.title,200)||row.status!=='prepared'||row.version!==1||!id(row.preparedBy)||typeof row.preparedAt!=='string'||row.preparedAt.length>40||!/^\d{4}-\d{2}-\d{2}T/.test(row.preparedAt)||!Number.isFinite(Date.parse(row.preparedAt))||!positive(row.approvalVersion)||typeof row.created!=='boolean'||row.legalEffect!==false||row.externalServices!==false)bad();
 const source=projectStaffSignatureSource(row);return Object.freeze({...Object.fromEntries(keys.filter(k=>!sourceKeys.includes(k)).map(k=>[k,row[k]])),...source});
}
export function createStaffSignaturePacketSdk({agencyId,read,write,projectApproval}={}){
 if(!id(agencyId)||typeof read!=='function'||typeof write!=='function'||typeof projectApproval!=='function')bad();
 return Object.freeze({capture(input,previous){
  if(!closed(input,['approvalId','version','key'])||!id(input.approvalId)||!positive(input.version)||typeof input.key!=='string'||input.key.length<16||input.key.length>128||/[\u0000-\u001f\u007f]/.test(input.key))bad();
  const row=projectApproval(copyData(previous));if(row.id!==input.approvalId||row.version!==input.version||row.actionType!=='signature_packet'||row.status!=='approved'||!id(row.claimId)||!id(row.createdBy)||!id(row.decidedBy)||row.createdBy===row.decidedBy||row.appliedSignaturePacketId||!approvalSourceMutationAllowed(row))bad();
  const source=projectStaffSignatureSource(row.preview),command=Object.freeze({agencyId,...input,claimId:row.claimId,title:row.title,source});commands.add(command);return command;
 },async execute(command){
  if(!commands.has(command)||command.agencyId!==agencyId)bad();
  const row=projectStaffSignaturePacket(await write('/v1/approvals/'+command.approvalId+'/apply-signature-packet',{method:'POST',headers:{'idempotency-key':command.key,'if-match':'"'+command.version+'"'},body:{},entity:'signature-packet'}),command);
  if(row.approvalVersion!==command.version||row.title!==command.title||sourceKeys.some(k=>JSON.stringify(row[k])!==JSON.stringify(command.source[k])))bad();return row;
 },async get(packetId,binding){
  if(!id(packetId)||!closed(binding,['approvalId','claimId'])||!id(binding.approvalId)||!id(binding.claimId))bad();
  return projectStaffSignaturePacket(await read('/v1/signature-packets/'+packetId),{packetId,...binding});
 }});
}
export async function staffSignaturePreparationDigest(command,{current=()=>false}={}){
 if(!commands.has(command)||current()!==true)bad();const value=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.signature-preparation.v1',...command})));if(current()!==true)bad();return [...new Uint8Array(value)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
