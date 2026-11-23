import {prepareReportFilters} from './staff-reports-sdk.js';
import {reportAgency,reportMember,reportSummary,reportDeferred} from './staff-reports-test-fixture.js';
export {reportDeferred};
export const exportId='a1750000-1111-4111-8111-111111111111',jobId='a1750000-2222-4222-8222-222222222222',exportNonce='a1750000-3333-4333-8333-333333333333';
export const exportArtifact=(filters={})=>({id:exportId,status:'ready',rowCount:2,byteSize:3,expiresAt:new Date(Date.now()+3600000).toISOString(),downloadUrl:'/v1/exports/'+exportId+'/content',appliedFilters:prepareReportFilters(filters),externalServices:false});
export const exportJob=(filters={})=>({id:jobId,status:'queued',filters:prepareReportFilters(filters),attempts:0,availableAt:new Date().toISOString(),failureCode:null,exportId:null,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),externalServices:false});
export function exportFixture(){
 const auth={mode:'workspace-unavailable',selectedAgency:{agencyId:reportAgency,membershipId:reportMember,role:'adjuster'}},map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},wire=[],denials=[];let context=auth,active=true,report={verified:true,busy:false,summary:reportSummary()};
 const sdk={list:async input=>{wire.push(['list',input]);return{items:[],nextCursor:null}},jobs:async input=>{wire.push(['jobs',input]);return{items:[],nextCursor:null}},create:async(f,k)=>{wire.push(['create',f,k]);return exportArtifact(f)},queue:async(f,k)=>{wire.push(['queue',f,k]);return exportJob(f)},download:async item=>{wire.push(['download',item]);return{id:item.id,fileName:'ocs-claims-'+item.id+'.csv',mediaType:'text/csv;charset=utf-8',bytes:new Uint8Array([97,98,99])}}};
 const client={capabilities:async()=>{wire.push(['capabilities']);return['claims.read']},claimExports:async options=>{wire.push(['factory']);if(!options.current())throw Object.assign(Error(),{status:409});return sdk}};
 return {auth,map,storage,sdk,client,wire,denials,getReport:()=>report,setReport:v=>report=v,setContext:v=>context=v,setActive:v=>active=v,options:{client,getContext:()=>context,getReport:()=>report,isActive:()=>active,getStorage:()=>storage,nonce:()=>exportNonce,onDenied:async e=>denials.push(e.status)}};
}
