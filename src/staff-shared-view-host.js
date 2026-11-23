import {captureStaffReadIdentity} from './staff-core-claim-loader.js';
import {STAFF_CLAIM_VIEW_COLUMNS} from '../packages/ocs-domain/src/staff-claim-views.js';
export function claimSharedViewHost(context,personal){
 const who=captureStaffReadIdentity(context);if(!who)return null;const current=()=>who.current()&&personal.current()&&context.staffClaimsView==='list';
 return{entityType:'claim',identity:{agencyId:who.agencyId,membershipId:who.actorId,role:who.role,current:who.current},current,ready:()=>current()&&context.staffCapabilitiesVerified&&!context.staffClaimsLoading&&!context.staffClaimsSaving&&!personal.busy&&(!context.staffClaimsPageReadIdentity||context.staffClaimsPageReadIdentity.current()),generation:()=>context.staffClaimsGeneration,client:()=>context.staffClaimsClientForSession(),
 configuration:()=>{const columns=[...(context.staffClaimsColumns??STAFF_CLAIM_VIEW_COLUMNS)];return{schemaVersion:columns.some(c=>c.startsWith('custom:'))?2:1,q:context.staffClaimsQuery,status:context.staffClaimsStatus,sort:context.staffClaimsSort,clientId:context.staffClaimsClientFilter??null,columns}},
 columns:()=>[...STAFF_CLAIM_VIEW_COLUMNS,...(context.staffClaimsPage?.customFieldColumns??[]).map(f=>({key:'custom:'+f.fieldKey,label:f.label}))],
 apply:async c=>{if(!current())return;context.staffClaimsQuery=c.q;context.staffClaimsStatus=c.status;context.staffClaimsSort=c.sort;context.staffClaimsClientFilter=c.clientId;context.staffClaimsColumns=[...c.columns];context.staffClaimsCursors=[null];await context.loadStaffClaimsPage(null)},
 onDenied:error=>{context.clearStaffClaimsWorkspace();context.staffClaimsView='list';context.staffClaimsError='No se pudo autorizar la cartera. Verifica la sesión y vuelve a intentar.';context.renderStaffAuthGate();if(error.status===401)try{void Promise.resolve(context.staffAuthSession.inspect()).catch(()=>{})}catch{}}
 };
}
