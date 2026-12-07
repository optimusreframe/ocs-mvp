import {createSharedViewJournal,sharedPublicationDigest,sharedGrantDigest} from './staff-shared-view-journal.js';
import {sharedEntity,sharedId,sharedContentInput,sharedPublicationInput,sharedGrantInput} from './staff-shared-view-record.js';
export function createSharedViewController(host,{storage,nonce=()=>globalThis.crypto.randomUUID(),publicationDigest=sharedPublicationDigest,grantDigest=sharedGrantDigest}={}){
 const entity=sharedEntity(host.entityType),who=host.identity;
 if(!who||!['agency_admin','adjuster','assistant','accounting'].includes(who.role))return null;
 sharedId(who.agencyId);sharedId(who.membershipId);
 let alive=true,busy=false,generation=host.generation(),items=[],nextCursor=null,audience='received',selected=null,name='',recipients=[],recipientCursor=null,chosen=[],grants=[],grantCursor=null,preview=null,message='',loaded=false,pubAttempt=null,grantAttempt=null,mutation=null,storageFailed=false,grantJournal=null,grantParent=null;
 const listeners=new Set(),disposals=new Set(),current=()=>alive&&who.current()&&host.current(),allowed=()=>current()&&host.ready();
 const journal=mode=>createSharedViewJournal({agencyId:who.agencyId,membershipId:who.membershipId,role:who.role,entityType:entity,...(mode?{mode:'grant',viewId:mode}:{}),current,...(storage?{storage}:{})}),pubJournal=journal();
 const pending=()=>({publication:pubJournal.read(),grant:grantJournal?.read()??{marker:null,error:null}});
 const resetSelection=()=>{selected=null;name='';grants=[];grantCursor=null;preview=null;chosen=[]};
 function syncGeneration(){if(generation===host.generation())return;generation=host.generation();items=[];nextCursor=null;recipients=[];recipientCursor=null;resetSelection();pubAttempt=null;grantAttempt=null;mutation=null;loaded=false;message='';}
 const emit=()=>{if(current())for(const fn of [...listeners])fn()};
 const blocked=()=>{const p=pending();return p.publication.marker||p.grant.marker||p.publication.error||p.grant.error||storageFailed};
 const canRead=()=>{const p=pending();return allowed()&&!busy&&!mutation&&!p.publication.marker&&!p.grant.marker};
 const canChange=()=>canRead()&&!blocked();
 const install=row=>{const nextAudience=row.access==='owner'?'owned':'received';if(audience!==nextAudience){audience=nextAudience;items=[];nextCursor=null;loaded=false;}selected=row;name=row.name;preview=null;items=[row,...items.filter(v=>v.id!==row.id)];if(row.access==='owner'&&grantParent!==row.id){grantParent=row.id;grantJournal=journal(row.id);grantAttempt=null;grants=[];grantCursor=null;}else if(row.access!=='owner'){grantParent=null;grantJournal=null;grantAttempt=null;grants=[];grantCursor=null;}};
 const retire=(store,marker)=>{try{store.retire(marker)}catch{storageFailed=true;throw Error('storage')}};
 async function run(action){
  syncGeneration();if(!allowed()||busy)return false;busy=true;message='';const captured=generation;emit();const valid=()=>allowed()&&captured===host.generation();
  try{const workspace=await host.client();if(!valid())return false;const sdk=await workspace.sharedViews(entity);if(!valid())return false;await action(sdk,valid);return valid();}
  catch(error){if(!valid())return false;if([401,403].includes(error.status)){items=[];recipients=[];resetSelection();pubAttempt=null;grantAttempt=null;mutation=null;host.onDenied(error);return false;}
   if(error.message==='storage'){storageFailed=true;message='storage';}
   else if([404,412].includes(error.status)){const id=selected?.id;resetSelection();items=items.filter(row=>row.id!==id);mutation=null;message=error.status===404?'missing':'changed';}
   else message=error.status===409?'conflict':'unconfirmed';return false;
  }finally{busy=false;emit();}
 }
 async function readGrants(sdk,valid,{append=false}={}){const id=selected?.id;if(!id||selected.access!=='owner')return;const page=await sdk.grants(id,{cursor:append?grantCursor:null});if(!valid()||selected?.id!==id)return;grants=append?[...grants.filter(g=>!page.items.some(n=>n.id===g.id)),...page.items]:[...page.items];grantCursor=page.nextCursor;if(append)return;const people=await sdk.recipients({limit:100});if(!valid()||selected?.id!==id)return;recipients=[...people.items];recipientCursor=people.nextCursor;}
 async function resolvePublication(sdk,valid,marker,result){if(!valid()||!pubJournal.matches(marker))return;
  if(result.state==='created'){const row=await sdk.read(result.viewId);if(!valid()||!pubJournal.matches(marker))return;if(row.access!=='owner')throw Error('scope');retire(pubJournal,marker);pubAttempt=null;install(row);message='published';await readGrants(sdk,valid);}
  else if(['deleted','cancelled'].includes(result.state)){retire(pubJournal,marker);pubAttempt=null;preview=null;name='';message=result.state;}
  else message='unknown';
 }
 async function resolveGrant(sdk,valid,store,parent,marker,result){if(!valid()||!store.matches(marker))return;
  if(['created','revoked','deleted','cancelled'].includes(result.state)){retire(store,marker);grantAttempt=null;preview=null;message=result.state==='created'?'granted':result.state;if(result.state==='deleted'){const id=selected?.id;resetSelection();items=items.filter(row=>row.id!==id)}else if(selected?.id===parent)await readGrants(sdk,valid);}
  else message='unknown';
 }
 const api={current,allowed,
  get blocked(){return current()&&(busy||Boolean(mutation));},
  get state(){syncGeneration();if(!allowed())return {items:[],recipients:[],chosen:[],grants:[],selected:null,name:'',preview:null,busy:false,message:'',pendingPublication:null,pendingGrant:null,storageError:false,canRetryPublication:false,canRetryGrant:false,mutationPending:false};const p=pending();return {items:[...items],nextCursor,audience,selected,name,recipients:[...recipients],recipientCursor,chosen:[...chosen],grants:[...grants],grantCursor,preview,busy,message,loaded,pendingPublication:p.publication.marker,pendingGrant:p.grant.marker,storageError:Boolean(storageFailed||p.publication.error||p.grant.error),canRetryPublication:Boolean(pubAttempt&&p.publication.marker&&pubJournal.matches(pubAttempt.marker)),canRetryGrant:Boolean(grantAttempt&&p.grant.marker&&grantJournal.matches(grantAttempt.marker)),mutationPending:Boolean(mutation)};},
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},onDispose(fn){disposals.add(fn);return()=>disposals.delete(fn)},
  draft(value){syncGeneration();if(!canChange())return;name=value;preview=null;emit()},
  choose(id,checked){syncGeneration();if(!canChange()||!recipients.some(r=>r.membershipId===id))return;const ids=new Set(chosen);if(checked)ids.add(id);else ids.delete(id);if(ids.size>25)return;chosen=[...ids];preview=null;emit()},
  newPublication(){syncGeneration();if(!canChange())return;resetSelection();grantJournal=null;grantParent=null;grantAttempt=null;message='';emit()},
  refresh(nextAudience=audience,{append=false}={}){syncGeneration();if(!canRead()||!['owned','received'].includes(nextAudience))return Promise.resolve(false);return run(async(sdk,valid)=>{const page=await sdk.list({audience:nextAudience,cursor:append&&nextAudience===audience?nextCursor:null});if(!valid())return;items=append&&audience===nextAudience?[...items.filter(row=>!page.items.some(n=>n.id===row.id)),...page.items]:[...page.items];audience=nextAudience;nextCursor=page.nextCursor;loaded=true;resetSelection();});},
  select(id){syncGeneration();if(!canRead())return Promise.resolve(false);return run(async(sdk,valid)=>{const row=await sdk.read(id);if(!valid())return;install(row);await readGrants(sdk,valid)});},
  loadRecipients({append=false}={}){syncGeneration();if(!canRead())return Promise.resolve(false);return run(async(sdk,valid)=>{const page=await sdk.recipients({limit:100,cursor:append?recipientCursor:null});if(!valid())return;recipients=append?[...recipients.filter(r=>!page.items.some(n=>n.membershipId===r.membershipId)),...page.items]:[...page.items];recipientCursor=page.nextCursor;});},
  moreGrants(){if(!canRead()||!grantCursor)return Promise.resolve(false);return run((sdk,valid)=>readGrants(sdk,valid,{append:true}));},
  review(kind='publish',target=null){syncGeneration();if(!canChange())return Promise.resolve(false);let body;
   try{if(kind==='publish')body=sharedPublicationInput(entity,{name,configuration:host.configuration(),recipientMembershipIds:[...chosen]});else if(kind==='update')body=sharedContentInput(entity,{name,configuration:host.configuration()});else if(kind==='grant')body=sharedGrantInput({recipientMembershipId:target});else if(!['delete','revoke'].includes(kind))throw Error();}catch{message='invalid';emit();return Promise.resolve(false)}
   return run(async(sdk,valid)=>{let row=selected;if(kind!=='publish'){if(!row||row.access!=='owner')return;row=await sdk.read(row.id);if(!valid())return;if(row.access!=='owner')throw Error('scope');selected=row;}const grant=kind==='revoke'?grants.find(g=>g.id===target&&g.status==='active'):null;if(kind==='revoke'&&!grant)return;preview=Object.freeze({kind,body:body??null,id:row?.id??null,version:row?.version??null,grantId:grant?.id??null,grantVersion:grant?.version??null,source:kind==='publish'||kind==='update'?JSON.stringify(body.configuration):null});message='review';});
  },
  keep(){if(!allowed()||busy)return;preview=null;emit()},
  confirm(){syncGeneration();if(!canChange()||!preview)return Promise.resolve(false);const review=preview;
   if(review.source!==null){let source;try{source=JSON.stringify(sharedContentInput(entity,{name:review.body.name,configuration:host.configuration()}).configuration)}catch{}if(source!==review.source){preview=null;message='changed';emit();return Promise.resolve(false)}}
   if(review.kind==='publish')return run(async(sdk,valid)=>{const hash=await publicationDigest(entity,review.body);if(!valid())return;const key=nonce(),marker=pubJournal.retain(key,hash);pubAttempt={body:review.body,key,marker};const result=await sdk.readCreationIntent(key);if(!valid()||!pubJournal.matches(marker))return;if(result.state!=='unknown')return resolvePublication(sdk,valid,marker,result);const row=await sdk.publish(review.body,key);if(valid())await resolvePublication(sdk,valid,marker,{state:'created',viewId:row.id});});
   if(review.kind==='grant')return run(async(sdk,valid)=>{const parent=review.id,store=grantJournal,hash=await grantDigest(entity,parent,review.version,review.body);if(!valid())return;const key=nonce(),marker=store.retain(key,hash);grantAttempt={body:review.body,parent,version:review.version,key,marker};const result=await sdk.readGrantCreationIntent(parent,key);if(!valid()||!store.matches(marker))return;if(result.state!=='unknown')return resolveGrant(sdk,valid,store,parent,marker,result);await sdk.createGrant(parent,review.version,review.body,key);if(!valid())return;await resolveGrant(sdk,valid,store,parent,marker,await sdk.readGrantCreationIntent(parent,key));});
   mutation={...review,key:nonce()};preview=null;return api.retryMutation();
  },
  recover(kind='publication',mode='read'){syncGeneration();if(!['publication','grant'].includes(kind)||!['read','fence','retry'].includes(mode)||mutation)return Promise.resolve(false);const store=kind==='publication'?pubJournal:grantJournal,parent=grantParent,s=store?.read();if(!s?.marker||s.error||storageFailed)return Promise.resolve(false);const marker=s.marker;
   return run(async(sdk,valid)=>{if(!store.matches(marker))return;const result=kind==='publication'?await(mode==='fence'?sdk.cancelCreationIntent(marker.key):sdk.readCreationIntent(marker.key)):await(mode==='fence'?sdk.cancelGrantCreationIntent(parent,marker.key):sdk.readGrantCreationIntent(parent,marker.key));if(!valid()||!store.matches(marker))return;
    const attempt=kind==='publication'?pubAttempt:grantAttempt;if(mode==='retry'&&result.state==='unknown'&&attempt&&store.matches(attempt.marker)&&attempt.key===marker.key){if(kind==='publication'){const row=await sdk.publish(attempt.body,attempt.key);if(valid())await resolvePublication(sdk,valid,marker,{state:'created',viewId:row.id})}else{await sdk.createGrant(attempt.parent,attempt.version,attempt.body,attempt.key);if(valid())await resolveGrant(sdk,valid,store,parent,marker,await sdk.readGrantCreationIntent(parent,marker.key))}}
    else if(kind==='publication')await resolvePublication(sdk,valid,marker,result);else await resolveGrant(sdk,valid,store,parent,marker,result);
   });
  },
  retryMutation(){if(!mutation)return Promise.resolve(false);const cmd=mutation;return run(async(sdk,valid)=>{const row=cmd.kind==='update'?await sdk.update(cmd.id,cmd.version,cmd.body,cmd.key):cmd.kind==='delete'?await sdk.remove(cmd.id,cmd.version,cmd.key):await sdk.revokeGrant(cmd.id,cmd.grantId,cmd.grantVersion,cmd.key);if(!valid()||mutation!==cmd)return;mutation=null;if(cmd.kind==='delete'){items=items.filter(v=>v.id!==cmd.id);resetSelection();message='deleted'}else if(cmd.kind==='update'){const fresh=await sdk.read(row.id);if(valid()){install(fresh);message='saved'}}else{message='revoked';await readGrants(sdk,valid)}});},
  reread(){if(!mutation||!allowed()||busy)return Promise.resolve(false);const id=mutation.id;mutation=null;resetSelection();return api.select(id)},
  apply(){
   syncGeneration();if(!canRead()||!selected)return Promise.resolve(false);
   const id=selected.id;
   return run(async(sdk,valid)=>{
    const observed=await sdk.read(id);if(!valid())return;
    const row=await sdk.read(id);if(!valid())return;
    const changed=observed.id!==row.id||observed.access!==row.access||observed.version!==row.version
      ||JSON.stringify(observed.configuration)!==JSON.stringify(row.configuration);
    if(changed)throw Object.assign(Error('The shared view changed while it was being applied.'),{status:412});
    await host.apply(row.configuration);
    if(valid()){install(row);message='applied'}
   });
  },
  dispose(){alive=false;items=[];recipients=[];resetSelection();pubAttempt=null;grantAttempt=null;mutation=null;listeners.clear();for(const fn of disposals)fn();disposals.clear()}
 };
 return Object.freeze(api);
}
