import {readStaffPortfolioPage,staffPortfolioCustomKeys} from './staff-portfolio-query.js';
import {captureStaffReadIdentity,hasPendingStaffClaimWork} from './staff-core-claim-loader.js';
const permissionFlags={staffClaimsCanWrite:'claims.write',staffClientsCanRead:'clients.read',staffClientsCanWrite:'clients.write',staffCanAssign:'claims.assign'};
const unavailable='La cartera o la sesión cambió. Actualiza la cartera.';
export function captureStaffPortfolioAction(context){
  const frame=context.staffClaimsPageReadIdentity,page=context.staffClaimsPage,cursors=[...context.staffClaimsCursors];
  return ()=>!context.staffClaimRelatedPreparation?.locked()&&!context.staffClaimClientIntake?.locked()&&!context.staffClaimCreateReview?.locked()&&context.staffClaimsView==='list'&&!context.staffClaimsLoading&&(!frame||context.staffClaimsPageReadIdentity===frame&&frame.current())&&context.staffClaimsPage===page&&cursors.length===context.staffClaimsCursors.length&&cursors.every((cursor,index)=>context.staffClaimsCursors[index]===cursor);
}
async function deny(context,scope,error){
  if(!scope.current())return;
  context.clearStaffClaimsWorkspace();context.staffClaimsView='list';
  context.staffClaimsQuery=scope.filters.q;context.staffClaimsStatus=scope.filters.status;context.staffClaimsSort=scope.filters.sort;context.staffClaimsClientFilter=scope.filters.clientId??null;context.staffClaimsCursors=[...scope.cursors];context.staffClaimsError='No se pudo autorizar la cartera. Verifica la sesión y vuelve a intentar.';
  const generation=context.staffClaimsGeneration;context.renderStaffAuthGate();
  if(error.status!==401)return;
  try{await context.staffAuthSession.inspect()}catch{/* Already redacted; no private state is restored. */}
  if(generation!==context.staffClaimsGeneration||context.staffClaimsView!=='list')return;
  if(context.staffAuthSession.snapshot.mode!=='workspace-unavailable')context.clearStaffClaimsWorkspace();
}
export async function loadStaffClaimsPageWithContext(context,cursor=null){
  if(context.staffClaimRelatedPreparation?.locked())return;
  if(context.staffClaimClientIntake?.locked())return;
  if(context.staffClaimCreateReview?.locked())return;
  const who=captureStaffReadIdentity(context);if(!who)return;
  if(context.staffClaimsDetail&&(hasPendingStaffClaimWork(context)||context.staffTaskSaving||context.staffCalendarSaving||context.staffCalendarPendingMutation)&&(!context.staffClaimDetailReadIdentity||context.staffClaimDetailReadIdentity.current()))return;
  const filters=Object.freeze({cursor,q:context.staffClaimsQuery,status:context.staffClaimsStatus,sort:context.staffClaimsSort,...(context.staffClaimsClientFilter?{clientId:context.staffClaimsClientFilter}:{})}),cursors=[...context.staffClaimsCursors];
  if((cursors.at(-1)??null)!==cursor)return;
  const customKeys=JSON.stringify(staffPortfolioCustomKeys(context));
  const generation=context.beginStaffClaimsPageRead();
  const owner=()=>who.current()&&context.staffClaimsGeneration===generation&&context.staffClaimsView==='list';
  const current=()=>owner()&&JSON.stringify(staffPortfolioCustomKeys(context))===customKeys&&context.staffClaimsQuery===filters.q&&context.staffClaimsStatus===filters.status&&context.staffClaimsSort===filters.sort&&(context.staffClaimsClientFilter??null)===(filters.clientId??null)&&context.staffClaimsCursors.length===cursors.length&&cursors.every((value,index)=>context.staffClaimsCursors[index]===value);
  const scope=Object.freeze({...who,filters,cursors:Object.freeze(cursors),generation,current});context.staffClaimsPageReadIdentity=scope;
  try{
    const client=await context.staffClaimsClientForSession();if(!current())return;
    const snapshot=await client.readCapabilitiesSnapshot();if(!current())return;
    if(snapshot.role!==who.role||!snapshot.capabilities.includes('claims.read')){await deny(context,scope,{status:snapshot.role!==who.role?401:403});return;}
    const page=await readStaffPortfolioPage(context,client,filters);if(!current())return;
    context.staffClaimsPage=page;context.staffCapabilitiesVerified=true;
    for(const[key,capability]of Object.entries(permissionFlags))context[key]=snapshot.capabilities.includes(capability);
  }catch(error){if(!current())return;if([401,403,404].includes(error.status)){await deny(context,scope,error);return;}context.staffClaimsError=error.status===400&&cursor?'El cursor de la cartera cambió. Actualiza desde la primera página.':error.message;}
  finally{if(owner()){context.staffClaimsLoading=false;if(!current())context.staffClaimsError=unavailable;context.renderStaffAuthGate()}}
}

// Refresh the live page after a confirmed create without resetting its recovery owner.
export async function refreshStaffPortfolioAfterClaimCreate(context,client,current){
  if(!current())return false;
  const auth=context.staffAuthSession.snapshot,page=context.staffClaimsPage,frame=context.staffClaimsPageReadIdentity,cursors=[...context.staffClaimsCursors],columns=JSON.stringify(context.staffClaimsColumns),filters={cursor:cursors.at(-1)??null,q:context.staffClaimsQuery,status:context.staffClaimsStatus,sort:context.staffClaimsSort,...(context.staffClaimsClientFilter?{clientId:context.staffClaimsClientFilter}:{})};
  const own=()=>current()&&context.staffAuthSession.snapshot===auth&&context.staffClaimsView==='list'&&context.staffClaimsPage===page&&context.staffClaimsPageReadIdentity===frame&&JSON.stringify(context.staffClaimsColumns)===columns&&context.staffClaimsQuery===filters.q&&context.staffClaimsStatus===filters.status&&context.staffClaimsSort===filters.sort&&(context.staffClaimsClientFilter??null)===(filters.clientId??null)&&cursors.length===context.staffClaimsCursors.length&&cursors.every((c,i)=>c===context.staffClaimsCursors[i]);
  const caps=await client.readCapabilitiesSnapshot();if(!own())return false;
  if(caps.role!==auth.selectedAgency?.role||!caps.capabilities.includes('claims.read'))throw Object.assign(Error('The portfolio could not be authorized.'),{status:caps.role!==auth.selectedAgency?.role?401:403});
  const fresh=await readStaffPortfolioPage(context,client,filters);if(!own())return false;
  context.staffClaimsPage=fresh;context.staffClaimsError='';return true;
}
