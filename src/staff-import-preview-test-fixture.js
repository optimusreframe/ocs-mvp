import {previewClaimImport} from '../packages/ocs-domain/src/import-preview.js';
import {createStaffImportPreviewSdk} from './staff-import-preview-sdk.js';
import {createStaffImportPreviewController} from './staff-import-preview-controller.js';
import {agencyId,membershipId,capabilities,deferred} from './staff-import-center-test-fixture.js';
export {deferred,agencyId,membershipId,capabilities};
export const csvHeaders=['source record id','source version','claim number','customer name','loss date','loss type','property address','property city','state','zip','unused PRIVATE'];
export const csvRow=(id='CW-PREVIEW-1',patch={})=>Object.assign(Object.fromEntries(csvHeaders.map((h,i)=>[h,[id,'v1','T2369-'+id,'PRIVATE <b>synthetic</b>','2026-11-01','water','100 Synthetic Local Way','Orlando','FL','32801','NEVER SEND PRIVATE'][i]])),patch);
export const csvText=(rows=[csvRow()])=>[csvHeaders,...rows.map(row=>csvHeaders.map(h=>row[h]??''))].map(cells=>cells.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\n');
export const csvFile=(value=csvText())=>({size:new TextEncoder().encode(value).byteLength,text:async()=>value,name:'DO NOT RETAIN PRIVATE.csv'});
export const response=(input,extra={})=>({...previewClaimImport({rows:input.rows,mapping:input.mapping}),source:'ClaimWizard',synthetic:false,externalServices:false,...extra});
export function fixture(){let auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'agency_admin'}},active=true,caps=capabilities();const calls=[],hooks={};const sdk=createStaffImportPreviewSdk({preview:async(body,signal)=>{calls.push(['preview',body,signal]);return hooks.preview?hooks.preview(body,signal):response(body);},timeoutMs:100});const client={importPreview:()=>sdk,async readCapabilitiesSnapshot(){calls.push(['caps']);return hooks.caps?hooks.caps():{role:auth.selectedAgency.role,capabilities:caps};}},options={client,getContext:()=>auth,isActive:()=>active};return{calls,hooks,sdk,client,options,create:extra=>createStaffImportPreviewController({...options,...extra}),setCaps:v=>caps=v,setAuth:v=>auth=v,setActive:v=>active=v,get auth(){return auth;}};}
