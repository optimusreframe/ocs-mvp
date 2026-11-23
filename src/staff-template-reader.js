const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const initial=()=>({authorized:false,sourceAllowed:false,checking:false,q:'',status:'',page:null,detail:null,preview:null,loading:false,loadingDetail:false,loadingPreview:false,message:'unverified',error:''});
// The existing template workspace owns transport and DTO validation. This reader
// owns the authenticated session, list generations and selected version.
export function createStaffTemplateReader({sdk,capabilities,getContext,onChange=()=>{},onAuthError=()=>{}}){
 let state=initial(),epoch=0,disposed=false,owner=null;const tokens={},seen=new Set();
 function identity(){let auth;try{auth=getContext()}catch{}const agency=auth?.selectedAgency,values={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};
  const valid=auth?.mode==='workspace-unavailable'&&uuid.test(values.agencyId??'')&&uuid.test(values.membershipId??'')&&typeof values.role==='string';
  return {role:values.role,own:()=>{try{return !disposed&&valid&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&Object.entries(values).every(([k,v])=>agency[k]===v)}catch{return false}}};
 }
 const binding=identity();
 function clear(message){epoch++;state={...initial(),message};seen.clear();for(const k of Object.keys(tokens))delete tokens[k]}
 function reconcile(){if(owner&&!owner.own()){clear('context');owner=null;return true}return false}
 function emit(){if(!disposed)onChange()}
 function allowed(){if(disposed)return false;if(reconcile()){emit();return false}return Boolean(owner?.own()&&state.authorized)}
 function active(own,generation,key,token){if(!own()||epoch!==generation){if(reconcile())emit();return false}return state.authorized&&tokens[key]===token}
 function deny(error){clear('denied');emit();if(error?.status===401)void onAuthError(error)}
 async function verify(){if(disposed)return;if(!binding.own()){clear('context');owner=null;emit();return}owner=identity();const candidate=owner;clear('unverified');state.checking=true;emit();const generation=epoch;
  try{const snapshot=await capabilities();if(!candidate.own()||epoch!==generation){if(reconcile())emit();return}
   if(snapshot?.role!==candidate.role||!Array.isArray(snapshot.capabilities)||!snapshot.capabilities.includes('documents.templates.manage')){deny({status:403});return}
   state.authorized=true;state.sourceAllowed=['documents.read','documents.write','documents.templates.manage'].every(c=>snapshot.capabilities.includes(c));state.checking=false;state.message='';emit();await load();
  }catch(error){if(candidate.own()&&epoch===generation){state.checking=false;if([401,403,404].includes(error.status))deny(error);else{state.message='verificationFailed';emit()}}else if(reconcile())emit()}
 }
 async function load(append=false){if(!allowed()||state.loading)return;const prior=state.page,cursor=append?prior?.nextCursor:null;if(append&&!cursor)return;
  const own=owner.own,generation=epoch,token=tokens.list=Symbol('list'),query={q:state.q,status:state.status,cursor,limit:25};
  tokens.detail=null;tokens.preview=null;state.detail=null;state.preview=null;state.loadingDetail=false;state.loadingPreview=false;state.loading=true;state.error='';if(!append){seen.clear();state.page=null}emit();
  const current=()=>active(own,generation,'list',token);
  try{if(!current())return;const page=await sdk.list(query);if(!current())return;const older=append?prior.items:[],ids=new Set(older.map(v=>v.id));
   if(page.nextCursor&&(page.nextCursor===cursor||seen.has(page.nextCursor))||page.items.some(v=>{if(ids.has(v.id))return true;ids.add(v.id);return false}))throw Error('Contradictory template page');
   if(cursor)seen.add(cursor);state.page=Object.freeze({items:Object.freeze([...older,...page.items]),nextCursor:page.nextCursor});
  }catch(error){if(!current())return;if([401,403,404].includes(error.status))deny(error);else state.error='readFailed'}
  finally{if(current()){state.loading=false;emit()}}
 }
 function filter({q,status}){if(!allowed()||typeof q!=='string'||q.length>100||!['','draft','archived'].includes(status))return;tokens.list=null;state.loading=false;state.q=q.trim();state.status=status;return load()}
 async function open(record){if(!allowed()||state.loading||!state.page?.items.includes(record))return;const own=owner.own,generation=epoch,token=tokens.detail=Symbol('detail');tokens.preview=null;state.detail=null;state.preview=null;state.loadingDetail=true;state.loadingPreview=false;state.error='';emit();const current=()=>active(own,generation,'detail',token);
  try{if(!current())return;const detail=await sdk.read(record.id);if(!current())return;if(detail.version!==record.version||detail.status!==record.status||detail.renderMode!==record.renderMode)throw Object.assign(Error('Template changed'),{status:412});state.detail=detail}
  catch(error){if(!current())return;if([401,403].includes(error.status))deny(error);else if(error.status===404){state.page=Object.freeze({...state.page,items:Object.freeze(state.page.items.filter(v=>v!==record))});state.error='missing'}else state.error=error.status===412?'changed':'readFailed'}
  finally{if(current()){state.loadingDetail=false;emit()}}
 }
 async function preview(){if(!allowed()||state.loadingDetail||state.loadingPreview||state.detail?.status!=='draft'||state.detail.renderMode!=='text-v1')return;const own=owner.own,generation=epoch,detail=state.detail,token=tokens.preview=Symbol('preview');state.preview=null;state.loadingPreview=true;state.error='';emit();const current=()=>active(own,generation,'preview',token)&&state.detail===detail;
  try{if(!current())return;const result=await sdk.preview(detail.id,detail.version);if(current())state.preview=result}
  catch(error){if(!current())return;if([401,403].includes(error.status))deny(error);else{state.error=[404,409,412].includes(error.status)?'changed':'readFailed';if([404,409,412].includes(error.status)){state.detail=null;state.loadingPreview=false;emit()}}}
  finally{if(current()){state.loadingPreview=false;emit()}}
 }
 return Object.freeze({verify,load,filter,open,preview,reconcile,rejectAccess:deny,current:allowed,view(){reconcile();return Object.freeze({...state})},dispose(){disposed=true;clear('unverified');owner=null}});
}
