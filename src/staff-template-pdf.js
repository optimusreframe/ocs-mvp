const blank=()=>({review:null,result:null,busy:false,message:''});
const snapshot=r=>Object.freeze({id:r.id,renderMode:r.renderMode,version:r.version,status:r.status,name:r.name,documentType:r.documentType,content:r.content,fieldMappings:Object.freeze(r.fieldMappings.map(v=>Object.freeze({...v})))});
const same=(a,b)=>JSON.stringify([a.id,a.renderMode,a.version,a.status,a.name,a.documentType,a.content,a.fieldMappings])===JSON.stringify([b.id,b.renderMode,b.version,b.status,b.name,b.documentType,b.content,b.fieldMappings]);
// PDF render is audited but creates no business document. Bytes live only in
// this owner; a download is a separate explicit action under current authority.
export function createStaffTemplatePdf({sdk,capabilities,getContext,current:readerCurrent,getSelected,canAct=()=>true,onDenied=()=>{},onChange=()=>{},download}){
 const auth=getContext(),agency=auth?.selectedAgency,identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};let state=blank(),source=null,captured=null,artifact=null,epoch=0,disposed=false;
 function bound(){try{return !disposed&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&Object.entries(identity).every(([k,v])=>agency[k]===v)&&readerCurrent()}catch{return false}}
 const emit=()=>{if(!disposed)onChange()};
 function clear(message=''){epoch++;state={...blank(),message};source=captured=artifact=null}
 function check(token,record){if(bound()&&epoch===token&&getSelected()===record&&same(record,captured)&&canAct())return true;if(epoch===token){clear('pdfContext');emit()}return false}
 async function fresh(token,record){const caps=await capabilities();if(!check(token,record))return false;if(caps?.role!==identity.role||!Array.isArray(caps.capabilities)||!caps.capabilities.includes('documents.templates.manage'))throw Object.assign(Error('Template PDF access changed.'),{status:403});const actual=await sdk.read(captured.id);if(!check(token,record))return false;if(!same(actual,captured)||actual.status!=='draft'||actual.renderMode!=='text-v1')throw Object.assign(Error('Template PDF version changed.'),{status:412});return true}
 async function run(record,fn){if(!bound()||!canAct()||state.busy)return false;const token=++epoch;state.busy=true;state.message='';emit();try{return await fn(token)}catch(error){if(check(token,record)){artifact=null;state.result=null;if([401,403].includes(error?.status)){clear('pdfDenied');onDenied(error)}else if([404,409,412].includes(error?.status)){clear('pdfChanged');emit()}else state.message='pdfFailed'}return false}finally{if(epoch===token){state.busy=false;emit()}}}
 return Object.freeze({
  view(){if(!bound())clear();else if(source&&(getSelected()!==source||!same(source,captured)||!canAct()))clear('pdfContext');return Object.freeze({...state,locked:Boolean(state.busy||state.review||state.result)})},
  begin(record){if(!bound()||!canAct()||state.busy||state.review||record!==getSelected()||record?.status!=='draft'||record.renderMode!=='text-v1')return false;source=record;captured=snapshot(record);return run(record,async token=>{if(!await fresh(token,record))return false;state.review=captured;return true})},
  generate(){if(!state.review||state.busy||artifact)return false;const record=source;return run(record,async token=>{if(!await fresh(token,record))return false;const result=await sdk.generateDemoPdf(captured.id,captured.version);if(!check(token,record)||!await fresh(token,record))return false;if(result.draftId!==captured.id||result.version!==captured.version||result.blob?.size!==result.byteSize||!/^[a-f0-9]{64}$/.test(result.sha256))throw Error('Invalid template PDF provenance.');artifact=result;state.result=Object.freeze({filename:result.filename,byteSize:result.byteSize,version:result.version});state.message='pdfReady';return true})},
  download(){if(!artifact||state.busy)return false;const record=source,saved=artifact;return run(record,async token=>{if(!await fresh(token,record)||artifact!==saved||!check(token,record))return false;const result=await download(saved.blob,saved.filename);if(!check(token,record)||artifact!==saved)return false;if(result===false)throw Error('Template PDF download unavailable.');state.message='pdfDownloaded';return true})},
  close(){if(state.busy)return false;clear();emit();return true},
  dispose(){disposed=true;clear()}
 });
}
