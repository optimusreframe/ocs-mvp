const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const initial=()=>({authorized:false,checking:false,caps:[],status:'',q:'',drafts:null,versions:null,detail:null,preview:null,loadingDrafts:false,loadingVersions:false,loadingDetail:false,loadingPreview:false,draftsError:'',versionsError:'',detailError:'',message:'unverified'});
export function createStaffWorkflowReader({sdk,capabilities,getContext,onChange=()=>{},onAuthError=()=>{}}){
 let state=initial(),owner=null,epoch=0,disposed=false;const tokens={},seen={drafts:new Set(),versions:new Set()};
 function identity(){let auth;try{auth=getContext()}catch{}const agency=auth?.selectedAgency,values={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};
  const valid=auth?.mode==='workspace-unavailable'&&uuid.test(values.agencyId??'')&&uuid.test(values.membershipId??'')&&typeof values.role==='string';
  const own=()=>{try{return !disposed&&valid&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&Object.entries(values).every(([k,v])=>agency[k]===v)}catch{return false}};
  return {own,role:values.role};
 }
 const binding=identity();
 function clear(message){epoch++;state={...initial(),message};for(const k of Object.keys(tokens))delete tokens[k];seen.drafts.clear();seen.versions.clear()}
 function reconcile(){if(owner&&!owner.own()){clear('context');owner=null;return true}return false}
 function emit(){if(!disposed)onChange()}
 function current(own,generation){if(!own()||generation!==epoch){if(reconcile())emit();return false}return state.authorized}
 function deny(error){clear('denied');emit();if(error?.status===401)void onAuthError(error)}
 function view(){reconcile();return state}
 function allowed(){return !disposed&&!reconcile()&&owner?.own()&&state.authorized}
 async function reauthorize(own,generation){
  let snapshot;
  try{snapshot=await capabilities()}
  catch(error){
   if(!current(own,generation))return false;
   if([401,403].includes(error?.status))deny(error);
   else{clear('verificationFailed');owner=null;emit()}
   return false;
  }
  if(!current(own,generation))return false;
  if(snapshot.role!==owner.role||!Array.isArray(snapshot.capabilities)||!snapshot.capabilities.includes('workflows.manage')){deny({status:403});return false}
  state.caps=[...snapshot.capabilities];
  return true;
 }
 async function verify(){if(disposed)return;if(!binding.own()){clear('context');owner=null;emit();return}const candidate=identity();clear('unverified');owner=candidate;state.checking=true;emit();if(!candidate.own()){state.checking=false;emit();return}
  const generation=epoch;try{const snapshot=await capabilities();if(!candidate.own()||epoch!==generation){if(reconcile())emit();return}
   if(snapshot.role!==candidate.role||!Array.isArray(snapshot.capabilities)||!snapshot.capabilities.includes('workflows.manage')){deny({status:403});return}
   state.caps=[...snapshot.capabilities];state.authorized=true;state.checking=false;state.message='';emit();await Promise.allSettled([load('drafts'),load('versions')]);
  }catch(error){if(candidate.own()&&epoch===generation){state.checking=false;if([401,403,404].includes(error.status))deny(error);else{state.message='verificationFailed';emit()}}else if(reconcile())emit()}
 }
 function recordKey(record,kind){return record.id+(kind==='versions'?':'+record.version:'')}
 async function load(kind,append=false){if(!allowed()||!['drafts','versions'].includes(kind))return;const own=owner.own,generation=epoch,prior=state[kind],cursor=append?prior?.nextCursor:null;
  if(append&&(!cursor||state[kind==='drafts'?'loadingDrafts':'loadingVersions']))return;
  const token=tokens[kind]=Symbol(kind),filter=JSON.stringify([state.status,state.q]),loading=kind==='drafts'?'loadingDrafts':'loadingVersions',errorKey=kind+'Error';state[loading]=true;state[errorKey]='';
  if(!append)seen[kind].clear();if(kind==='drafts'){tokens.detail=null;state.detail=null;state.preview=null;state.loadingDetail=false;state.loadingPreview=false;state.detailError=''}emit();
  const active=()=>current(own,generation)&&tokens[kind]===token&&(kind!=='drafts'||JSON.stringify([state.status,state.q])===filter);
  try{if(!active())return;const page=kind==='drafts'?await sdk.list({status:state.status,q:state.q,cursor}):await sdk.versions({cursor});if(!active()||!await reauthorize(own,generation)||!active())return;
   const older=prior?.items??[],rows=append?older:[];
   if(page.nextCursor&&(page.nextCursor===cursor||seen[kind].has(page.nextCursor))||append&&page.items.some(v=>rows.some(r=>recordKey(v,kind)===recordKey(r,kind)))||page.items.some(v=>older.some(r=>r.id===v.id&&r.version>v.version&&kind==='drafts')))throw Error('Contradictory workflow page');
   if(cursor)seen[kind].add(cursor);state[kind]={items:[...rows,...page.items],nextCursor:page.nextCursor};
  }catch(error){if(!active())return;if([401,403,404].includes(error.status))deny(error);else state[errorKey]='readFailed'}
  finally{if(active()){state[loading]=false;emit()}}
 }
 function filter({q,status}){if(!allowed()||typeof q!=='string'||q.length>100||!['','draft','archived','published'].includes(status))return;state.q=q.trim();state.status=status;state.drafts=null;void load('drafts')}
 async function open(record){if(!allowed()||state.loadingDrafts||!state.drafts?.items.includes(record))return;
  const own=owner.own,generation=epoch,page=state.drafts,token=tokens.detail=Symbol('detail');state.detail=null;state.preview=null;state.loadingDetail=true;state.loadingPreview=false;state.detailError='';emit();
  const active=()=>current(own,generation)&&tokens.detail===token&&state.drafts===page;
  try{if(!active())return;const detail=await sdk.detail(record.id);if(!active()||!await reauthorize(own,generation)||!active())return;if(detail.version!==record.version||detail.status!==record.status)throw Object.assign(Error('Workflow changed'),{status:412});state.detail=detail}
  catch(error){if(!active())return;if([401,403].includes(error.status))deny(error);else if(error.status===404){state.drafts={...page,items:page.items.filter(v=>v!==record)};state.loadingDetail=false;state.detailError='missing';emit()}else state.detailError=error.status===412?'changed':'readFailed'}
  finally{if(active()){state.loadingDetail=false;emit()}}
 }
 async function preview(){if(!allowed()||state.loadingDetail||state.loadingPreview||!state.detail)return;
  const own=owner.own,generation=epoch,detail=state.detail,token=tokens.preview=Symbol('preview');state.loadingPreview=true;state.preview=null;state.detailError='';emit();
  const active=()=>current(own,generation)&&tokens.preview===token&&state.detail===detail;
  try{if(!active())return;const result=await sdk.preview(detail);if(active()&&await reauthorize(own,generation)&&active())state.preview=result}
  catch(error){if(!active())return;if([401,403].includes(error.status))deny(error);else state.detailError=[404,412].includes(error.status)?'changed':'readFailed'}
  finally{if(active()){state.loadingPreview=false;emit()}}
 }
 return Object.freeze({view,verify,load,filter,open,preview,rejectAccess:deny,current:()=>Boolean(allowed()),reconcile,dispose(){disposed=true;clear('unverified');owner=null}});
}
