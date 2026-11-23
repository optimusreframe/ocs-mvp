import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beginClaimDetailTabRequest, beginCustomerClaimDetailOperation, claimDetailResponseBelongsToClaim, claimPropertyPolicyBelongsToClaim, isCurrentClaimDetailTabRequest, isCurrentCustomerClaimDetailOperation } from './claim-detail-response-scope.js';
import { redactCustomerClaimDetailState } from './customer-access-redaction.js';
import { clearCustomerDataOnActorChange, invalidateRequestContext } from './permission-form-state.js';
import { appendCursorPage } from './cursor-pages.js';

const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const loader = source.slice(source.indexOf('async function loadLocalClaimLinkedDetail'), source.indexOf('async function refreshLocalClaimDetailConflict'));
const roleSwitcher = source.slice(source.indexOf('function applyDemoRole'), source.indexOf('function syncRoleBoundControls'));
const claimDetailRenderer = source.slice(source.indexOf('function renderLocalClaimLinkedDetails'), source.indexOf('function createLocalClaimLinkedForm'));
const dossierRedactor = source.match(/function redactLocalCustomerDossierAfterDeniedRead\(message,status=401\)\{[\s\S]*?\n\}/)?.[0] ?? '';

test('returning to a cached dossier tab restores its own summary rather than the previous tab message', async () => {
  for(const [tab,cached,expected] of [
    ['workflow',{body:{workflowVersion:1,stage:'intake',transitions:[{key:'send_review'}]}},'Workflow publicado v1 · 1 transición(es) disponibles desde intake.'],
    ['tasks',{body:{items:[{id:'task-a'},{id:'task-b'}]}},'2 registro(s) · scope del claim aplicado.'],
    ['notes',{error:'Synthetic note read unavailable'},'Synthetic note read unavailable'],
  ]){
    const detail={claimId:'claim-a',tab:'customFields',data:{[tab]:cached},pageErrors:{},busy:'',message:'0 registro(s) · scope del claim aplicado.'};
    let renderedMessage;
    const dependencies={syncLocalCustomerAgencyContext(){},localApiDemoActor:()=> 'admin-demo',state:{roleDemo:'Admin'},
      localCustomerWorkspace:{agencyContext:'agency-a',clientId:'client-a',claimDetail:detail},localCustomerRequestContext:{version:1},
      localClaimDetailAllowed:()=>true,localClaimDetailCanRead:()=>true,
      renderLocalCustomerWorkspace(){renderedMessage=detail.message;}};
    const run=new Function(...Object.keys(dependencies),`return (${loader})`)(...Object.values(dependencies));
    await run('claim-a',tab);
    assert.equal(renderedMessage,expected,`${tab} summary must come from its own cached result`);
  }
});

test('demo role changes synchronously clear role-bound claim detail data before rendering', () => {
  assert.match(roleSwitcher, /state\.roleDemo\s*=\s*role;\s*syncLocalCustomerAgencyContext\(\);/);
});

test('portal request activity is rendered with readable Spanish labels', () => {
  assert.match(claimDetailRenderer, /'portal_request\.created':'Solicitud del portal creada'/);
  assert.match(claimDetailRenderer, /'portal_request\.updated':'Solicitud del portal actualizada'/);
  assert.match(claimDetailRenderer, /portal_request:'Solicitud del portal'/);
});

test('relationship-sensitive claim tabs bypass cached projections and refresh the claim snapshot', () => {
  assert.match(loader, /const refreshClaimSnapshot=\['documents','propertyPolicy','mortgages'\]\.includes\(tab\)/);
  assert.match(loader, /detail\.data\[tab\]&&!refreshClaimSnapshot/);
  assert.match(loader, /`\/v1\/claims\/\$\{encodeURIComponent\(claimId\)\}`/);
  assert.match(loader, /latestClaim\.body\.version!==claimRecord\.version/);
});

test('a changed claim version invalidates linked projections and document recipients before refetch', () => {
  assert.match(loader, /delete detail\.data\.propertyPolicy;delete detail\.data\.mortgages/);
  assert.match(loader, /detail\.publicationPolicyholders=undefined/);
  assert.match(loader, /claimRecord\?\.propertyId\?`\/v1\/properties\/\$\{encodeURIComponent\(claimRecord\.propertyId\)\}\/mortgages/);
  assert.match(loader, /claimPropertyPolicyBelongsToClaim\(body,claimRecord\)/);
});

test('missing relationship projections in the open claim detail trigger a fresh authorized read', () => {
  const renderer = source.slice(source.indexOf('function renderLocalClaimLinkedDetails'), source.indexOf('function createLocalClaimLinkedForm'));
  assert.match(renderer, /canRead&&!data&&\['propertyPolicy','mortgages'\]\.includes\(detail\.tab\)/);
  assert.match(renderer, /localCustomerWorkspace\.claimDetail===detail&&detail\.claimId===claim\.id/);
  assert.match(renderer, /detail\.tab===missingRelationshipTab&&localClaimDetailCanRead\(missingRelationshipTab\)&&!detail\.data\[missingRelationshipTab\]&&!detail\.busy\)void loadLocalClaimLinkedDetail\(claim\.id,missingRelationshipTab\)/);
});

test('claim detail loader fences every awaited read and does not commit denied or stale responses', () => {
  assert.match(loader, /const isCurrent=\(\)=>isCurrentClaimDetailTabRequest\(detail,tab,requestId\)&&isCurrentCustomerClaimDetailOperation\(operation,/);
  assert.match(loader, /await localCustomerRequest\(`\/v1\/claims\/\$\{encodeURIComponent\(claimId\)\}`\);if\(!isCurrent\(\)\)return/);
  assert.match(loader, /await localCustomerRequest\(`\/v1\/properties\/\$\{encodeURIComponent\(claimRecord\.propertyId\)\}`\);if\(!isCurrent\(\)\)return/);
  assert.match(loader, /await localCustomerRequest\(`\/v1\/policies\/\$\{encodeURIComponent\(claimRecord\.policyId\)\}`\):null;if\(!isCurrent\(\)\)return/);
  assert.match(loader, /result=await localCustomerRequest\(`\$\{url\.pathname\}\$\{url\.search\}`\);if\(!isCurrent\(\)\)return/);
  assert.match(loader, /if\(previous\)result\.body=appendCursorPage\(previous,result\.body\);detail\.data\[tab\]=result/);
  assert.match(loader, /catch\(error\)\{if\(!isCurrent\(\)\)return;if\(readAccessDenied\(error\)\)/);
  assert.match(loader, /finally\{if\(isCurrent\(\)&&detail\.busy===tab\)/);
});

test('claim detail loader discards a pending API response after actor, role, agency, or read access changes', async () => {
  const claimId='11111111-1111-4111-8111-111111111111';
  for(const change of ['actor','role','agency','permission']){
    let actor='adjuster-demo';let role='Adjuster';let agency='agency-A-v1';let canRead=true;let resolveRead;
    const detail={claimId,tab:'tasks',data:{},pageErrors:{},busy:'',message:''};
    const workspace={agencyContext:agency,clientId:'client-A',claimDetail:detail,data:{}};
    const requestContext={version:1};
    const requestVersions={};
    const request=new Promise(resolve=>{resolveRead=resolve});
    const dependencies={
      syncLocalCustomerAgencyContext(){},
      localApiDemoActor:()=>actor,
      state:{get roleDemo(){return role}},
      localCustomerWorkspace:workspace,
      localCustomerRequestContext:requestContext,
      localClaimDetailAllowed:()=>true,
      localClaimDetailCanRead:()=>canRead,
      localCustomerRequest:()=>request,
      beginClaimDetailTabRequest:(target,tab)=>beginClaimDetailTabRequest(target,tab),
      beginCustomerClaimDetailOperation,
      isCurrentClaimDetailTabRequest:(target,tab,id)=>isCurrentClaimDetailTabRequest(target,tab,id),
      isCurrentCustomerClaimDetailOperation,
      currentLocalCustomerAgencyContext:()=>agency,
      localClaimDetailTabs:[],
      localClaimDetailWriteCapability:()=> 'tasks.write',
      renderLocalCustomerWorkspace(){},
      claimDetailResponseBelongsToClaim:()=>true,
      claimPropertyPolicyBelongsToClaim:()=>true,
      appendCursorPage:(_previous,next)=>next,
      readAccessDenied:()=>false,
      redactLocalCustomerDossierAfterDeniedRead(){throw new Error('stale response must not trigger current-access redaction')},
      redactCustomerClaimDetailState(){throw new Error('stale response must not trigger current-access redaction')},
      location:{origin:'http://127.0.0.1:5176'},
    };
    const names=Object.keys(dependencies);
    const run=new Function(...names,`return (${loader})`)(...Object.values(dependencies));
    const pending=run(claimId,'tasks');
    assert.equal(detail.busy,'tasks',`${change}: request starts before the context changes`);
    if(change==='actor')actor='admin-demo';
    if(change==='role')role='Admin';
    if(change==='agency')agency='agency-B-v1';
    if(change==='permission')canRead=false;
    resolveRead({body:{items:[{id:'late-task',claimId}],nextCursor:null}});
    await pending;
    assert.equal(detail.data.tasks,undefined,`${change}: stale data is not committed`);
  }
});

test('claim detail pagination discards a page resolved after switching nested tabs', async () => {
  const claimId='11111111-1111-4111-8111-111111111111';
  const cachedWorkflow={body:{id:claimId,workflowVersion:1,stage:'intake',transitions:[{key:'send_review'}]}};
  const detail={claimId,tab:'tasks',data:{tasks:{body:{items:[{id:'already-visible',claimId}],nextCursor:'next'}},workflow:cachedWorkflow},pageErrors:{},busy:'',message:''};
  const workspace={agencyContext:'agency-A-v1',clientId:'client-A',claimDetail:detail,data:{claims:{body:{items:[{id:claimId,clientId:'client-A',version:1}]}}}};
  let resolvePage;
  const pendingPage=new Promise(resolve=>{resolvePage=resolve});
  const dependencies={
    syncLocalCustomerAgencyContext(){},localApiDemoActor:()=> 'adjuster-demo',state:{roleDemo:'Adjuster'},localCustomerWorkspace:workspace,
    localCustomerRequestContext:{version:1},localClaimDetailAllowed:()=>true,localClaimDetailCanRead:()=>true,
    localCustomerRequest:()=>pendingPage,beginClaimDetailTabRequest:(target,tab)=>beginClaimDetailTabRequest(target,tab),beginCustomerClaimDetailOperation,
    isCurrentClaimDetailTabRequest:(target,tab,id)=>isCurrentClaimDetailTabRequest(target,tab,id),isCurrentCustomerClaimDetailOperation,
    currentLocalCustomerAgencyContext:()=> 'agency-A-v1',localClaimDetailTabs:[],localClaimDetailWriteCapability:()=> 'tasks.write',renderLocalCustomerWorkspace(){},
    claimDetailResponseBelongsToClaim:()=>true,claimPropertyPolicyBelongsToClaim:()=>true,appendCursorPage,
    readAccessDenied:()=>false,redactLocalCustomerDossierAfterDeniedRead(){throw new Error('stale response must not redact current access')},
    redactCustomerClaimDetailState(){throw new Error('stale response must not redact current access')},location:{origin:'http://127.0.0.1:5176'},
  };
  const run=new Function(...Object.keys(dependencies),`return (${loader})`)(...Object.values(dependencies));
  const loading=run(claimId,'tasks',true);
  assert.equal(detail.busy,'tasks','the next page is in flight before switching');
  await run(claimId,'workflow');
  resolvePage({body:{items:[{id:'late-task',claimId}],nextCursor:null}});
  await loading;
  assert.deepEqual(detail.data.tasks.body.items.map(item=>item.id),['already-visible']);
  assert.equal(detail.data.workflow,cachedWorkflow,'switching reuses the authorized workflow projection');
  assert.equal(detail.message,'Workflow publicado v1 · 1 transición(es) disponibles desde intake.');
  assert.equal(detail.busy,'','a discarded page cannot leave the cached current tab behind a permanent loading indicator');
});

test('claim detail loader applies current 403 redaction and 404 claim revocation cleanup', async () => {
  const claimId='11111111-1111-4111-8111-111111111111';
  for(const status of [403,404]){
    const error=Object.assign(new Error(status===403?'Acceso revocado.':'Claim no disponible.'),{status});
    const detail={claimId,tab:'notes',data:{notes:{body:{items:[{id:'private-note',claimId}],nextCursor:'next'}}},pageErrors:{notes:''},busy:'',message:'',form:'notes',editItem:{id:'private-note'}};
    const workspace={agencyContext:'agency-A-v1',clientId:'client-A',claimDetail:detail,data:{claims:{body:{items:[{id:claimId,clientId:'client-A'}]}}}};
    const requestContext={version:1};
    const dependencies={
      syncLocalCustomerAgencyContext(){},
      localApiDemoActor:()=> 'adjuster-demo',
      state:{roleDemo:'Adjuster'},
      localCustomerWorkspace:workspace,
      localCustomerRequestContext:requestContext,
      localClaimDetailAllowed:()=>true,
      localClaimDetailCanRead:()=>true,
      localCustomerRequest:async()=>{throw error},
      beginClaimDetailTabRequest:(target,tab)=>beginClaimDetailTabRequest(target,tab),
      beginCustomerClaimDetailOperation,
      isCurrentClaimDetailTabRequest:(target,tab,id)=>isCurrentClaimDetailTabRequest(target,tab,id),
      isCurrentCustomerClaimDetailOperation,
      currentLocalCustomerAgencyContext:()=> 'agency-A-v1',
      localClaimDetailTabs:[],
      localClaimDetailWriteCapability:()=> 'notes.write',
      renderLocalCustomerWorkspace(){},
      claimDetailResponseBelongsToClaim:()=>true,
      claimPropertyPolicyBelongsToClaim:()=>true,
      appendCursorPage:(_previous,next)=>next,
      readAccessDenied:candidate=>[401,403,404].includes(candidate.status),
      redactLocalCustomerDossierAfterDeniedRead(){throw new Error('401 path is not under test here')},
      redactCustomerClaimDetailState,
      location:{origin:'http://127.0.0.1:5176'},
    };
    const run=new Function(...Object.keys(dependencies),`return (${loader})`)(...Object.values(dependencies));
    await run(claimId,'notes',true);
    if(status===403){
      assert.deepEqual(detail.data.notes,{error:error.message});
      assert.equal(detail.form,'');
      assert.equal(detail.editItem,null);
      assert.equal(detail.busy,'');
      assert.equal(detail.requestVersions.notes,2);
    }else{
      assert.deepEqual(workspace.data.claims.body.items,[]);
      assert.equal(workspace.claimDetail.claimId,'');
      assert.deepEqual(workspace.claimDetail.data,{});
    }
  }
});

test('claim detail loader applies 401 session redaction to the complete customer dossier', async () => {
  const claimId='11111111-1111-4111-8111-111111111111';
  const error=Object.assign(new Error('La sesión expiró.'),{status:401});
  const detail={claimId,tab:'notes',data:{notes:{body:{items:[{id:'private-note',claimId}],nextCursor:'next'}}},pageErrors:{},busy:'',message:'',form:'notes',editItem:{id:'private-note'}};
  const workspace={actor:'adjuster-demo',agencyContext:'agency-A-v1',clientId:'client-A',claimDetail:detail,data:{claims:{body:{items:[{id:claimId,clientId:'client-A'}]}}}};
  const directory={items:[{id:'private-client'}],nextCursor:'next',busy:false};
  const requestContext={version:1};
  const mortgageContext={version:1};
  const localTabs=new Map([['client-A:claims',4],['client-A:notes',9]]);
  const makeRedactor=new Function('localApiDemoActor','localCustomerWorkspace','localClientDirectory','localCustomerRequestContext','localMortgageRequestContext','localTabs','clearLocalCustomerNoteEditor','invalidateRequestContext','clearCustomerDataOnActorChange','currentLocalCustomerAgencyContext','renderLocalCustomerWorkspace',`
    let localClientDirectoryRequestSequence=12;let localMortgageBusy=true;let localMortgageActor='adjuster-demo';let localMortgagePropertyId='property-private';let localMortgageLoadedPropertyId='property-private';let localMortgageItems=[{id:'private-mortgage'}];let localMortgageNextCursor='next';let localMortgageMoreError='';let localMortgageErrorStatus=0;let localMortgageMessage='';
    const localCustomerTabRequestVersions=localTabs;
    const redact=${dossierRedactor};
    return {redact,requestSequence:()=>localClientDirectoryRequestSequence,tabVersions:()=>Object.fromEntries(localCustomerTabRequestVersions)};
  `);
  const redaction=makeRedactor(()=> 'adjuster-demo',workspace,directory,requestContext,mortgageContext,localTabs,()=>{},invalidateRequestContext,clearCustomerDataOnActorChange,()=> 'agency-A-v1',()=>{});
  const dependencies={
    syncLocalCustomerAgencyContext(){},localApiDemoActor:()=> 'adjuster-demo',state:{roleDemo:'Adjuster'},localCustomerWorkspace:workspace,
    localCustomerRequestContext:requestContext,localClaimDetailAllowed:()=>true,localClaimDetailCanRead:()=>true,
    localCustomerRequest:async()=>{throw error},beginClaimDetailTabRequest:(target,tab)=>beginClaimDetailTabRequest(target,tab),beginCustomerClaimDetailOperation,
    isCurrentClaimDetailTabRequest:(target,tab,id)=>isCurrentClaimDetailTabRequest(target,tab,id),isCurrentCustomerClaimDetailOperation,
    currentLocalCustomerAgencyContext:()=> 'agency-A-v1',localClaimDetailTabs:[],localClaimDetailWriteCapability:()=> 'notes.write',renderLocalCustomerWorkspace(){},
    claimDetailResponseBelongsToClaim:()=>true,claimPropertyPolicyBelongsToClaim:()=>true,appendCursorPage:(_previous,next)=>next,
    readAccessDenied:candidate=>candidate.status===401,redactLocalCustomerDossierAfterDeniedRead:redaction.redact,
    redactCustomerClaimDetailState,location:{origin:'http://127.0.0.1:5176'},
  };
  const run=new Function(...Object.keys(dependencies),`return (${loader})`)(...Object.values(dependencies));
  await run(claimId,'notes',true);
  assert.equal(requestContext.version,2);
  assert.equal(mortgageContext.version,2);
  assert.equal(redaction.requestSequence(),13);
  assert.deepEqual(workspace.data,{});
  assert.equal(workspace.clientId,'');
  assert.equal(workspace.claimDetail.claimId,'');
  assert.deepEqual(workspace.claimDetail.data,{});
  assert.deepEqual(directory.items,[]);
  assert.equal(directory.nextCursor,null);
  assert.equal(directory.error,'La sesión expiró.');
  assert.deepEqual(redaction.tabVersions(),{'client-A:claims':5,'client-A:notes':10});
});

test('claim detail loader resolves all ten tabs through claim-scoped routes and validates relationship projections', async () => {
  const claimId='11111111-1111-4111-8111-111111111111';
  const clientId='client-A';
  const propertyId='property-A';
  for(const tab of ['tasks','documents','notes','activity','email','phone','workflow','customFields','propertyPolicy','mortgages']){
    const detail={claimId,tab,data:{},pageErrors:{},busy:'',message:''};
    const workspace={agencyContext:'agency-A-v1',clientId,claimDetail:detail,data:{claims:{body:{items:[{id:claimId,clientId,version:1,propertyId,policyId:null}]}}}};
    const calls=[];
    const currentClaim={id:claimId,clientId,version:1,propertyId,policyId:null};
    const responseFor=url=>{
      if(url===`/v1/claims/${claimId}`)return {body:currentClaim};
      if(url===`/v1/properties/${propertyId}`)return {body:{id:propertyId,clientId}};
      if(url.startsWith(`/v1/properties/${propertyId}/mortgages?`))return {body:{items:[{id:'mortgage-A',propertyId}],nextCursor:null}};
      if(url.startsWith(`/v1/tasks?`))return {body:{items:[{id:'task-A',claimId}],nextCursor:null}};
      if(url===`/v1/claims/${claimId}/documents?limit=25`)return {body:{items:[{id:'document-A',claimId}],nextCursor:null}};
      if(url.startsWith(`/v1/claims/${claimId}/notes?`))return {body:{items:[{id:'note-A',claimId}],nextCursor:null}};
      if(url===`/v1/claims/${claimId}/activity?limit=25`)return {body:{claimId,items:[]}};
      if(url.startsWith('/v1/email-matches?'))return {body:{items:[{id:'email-A',claimId}],nextCursor:null}};
      if(url.startsWith('/v1/phone-matches?'))return {body:{items:[{id:'phone-A',claimId}],nextCursor:null}};
      if(url===`/v1/claims/${claimId}/workflow`)return {body:{id:claimId,stage:'intake',transitions:[],workflowVersion:1}};
      if(url===`/v1/claims/${claimId}/custom-fields`)return {body:{entityType:'claim',entityId:claimId,version:1,items:[]}};
      throw new Error(`Unexpected claim detail route: ${url}`);
    };
    const dependencies={
      syncLocalCustomerAgencyContext(){},localApiDemoActor:()=> 'adjuster-demo',state:{roleDemo:'Adjuster'},localCustomerWorkspace:workspace,
      localCustomerRequestContext:{version:1},localClaimDetailAllowed:()=>true,localClaimDetailCanRead:()=>true,
      localCustomerRequest:async url=>{calls.push(url);return responseFor(url)},
      beginClaimDetailTabRequest:(target,key)=>beginClaimDetailTabRequest(target,key),beginCustomerClaimDetailOperation,
      isCurrentClaimDetailTabRequest:(target,key,id)=>isCurrentClaimDetailTabRequest(target,key,id),isCurrentCustomerClaimDetailOperation,
      currentLocalCustomerAgencyContext:()=> 'agency-A-v1',localClaimDetailTabs:[],localClaimDetailWriteCapability:()=> '',renderLocalCustomerWorkspace(){},
      claimDetailResponseBelongsToClaim,claimPropertyPolicyBelongsToClaim,appendCursorPage:(_previous,next)=>next,
      readAccessDenied:()=>false,redactLocalCustomerDossierAfterDeniedRead(){throw new Error('unexpected access redaction')},
      redactCustomerClaimDetailState(){throw new Error('unexpected access redaction')},location:{origin:'http://127.0.0.1:5176'},
    };
    const run=new Function(...Object.keys(dependencies),`return (${loader})`)(...Object.values(dependencies));
    await run(claimId,tab);
    assert.ok(detail.data[tab],`${tab}: loader stores a result`);
    assert.equal(detail.data[tab].error,undefined,`${tab}: valid claim-scoped data is accepted`);
    assert.ok(calls.every(path=>path.includes(claimId)||path.startsWith(`/v1/properties/${propertyId}`)),`${tab}: requests stay bound to the selected claim and its property`);
    if(tab==='propertyPolicy')assert.deepEqual(detail.data[tab].body,{property:{id:propertyId,clientId},policy:null});
    if(tab==='mortgages')assert.equal(detail.data[tab].body.items[0].propertyId,propertyId);
    if(['tasks','documents','notes','email','phone'].includes(tab))assert.equal(detail.data[tab].body.items[0].claimId,claimId);
  }
});

test('claim detail pagination keeps prior rows, requests the current cursor, and deduplicates records', async () => {
  const claimId='11111111-1111-4111-8111-111111111111';
  const cursor='cursor-next-page';
  const detail={claimId,tab:'tasks',data:{tasks:{body:{items:[{id:'task-first',claimId}],nextCursor:cursor}}},pageErrors:{},busy:'',message:''};
  const workspace={agencyContext:'agency-A-v1',clientId:'client-A',claimDetail:detail,data:{}};
  let requestUrl='';
  const dependencies={
    syncLocalCustomerAgencyContext(){},localApiDemoActor:()=> 'adjuster-demo',state:{roleDemo:'Adjuster'},localCustomerWorkspace:workspace,
    localCustomerRequestContext:{version:1},localClaimDetailAllowed:()=>true,localClaimDetailCanRead:()=>true,
    localCustomerRequest:async url=>{requestUrl=url;return {body:{items:[{id:'task-first',claimId},{id:'task-second',claimId}],nextCursor:null}}},
    beginClaimDetailTabRequest:(target,tab)=>beginClaimDetailTabRequest(target,tab),beginCustomerClaimDetailOperation,
    isCurrentClaimDetailTabRequest:(target,tab,id)=>isCurrentClaimDetailTabRequest(target,tab,id),isCurrentCustomerClaimDetailOperation,
    currentLocalCustomerAgencyContext:()=> 'agency-A-v1',localClaimDetailTabs:[],localClaimDetailWriteCapability:()=> 'tasks.write',renderLocalCustomerWorkspace(){},
    claimDetailResponseBelongsToClaim,claimPropertyPolicyBelongsToClaim,appendCursorPage,readAccessDenied:()=>false,
    redactLocalCustomerDossierAfterDeniedRead(){throw new Error('unexpected access redaction')},redactCustomerClaimDetailState(){throw new Error('unexpected access redaction')},
    location:{origin:'http://127.0.0.1:5176'},
  };
  const run=new Function(...Object.keys(dependencies),`return (${loader})`)(...Object.values(dependencies));
  await run(claimId,'tasks',true);
  assert.match(requestUrl,new RegExp(`claimId=${claimId}`));
  assert.match(requestUrl,new RegExp(`cursor=${cursor}`));
  assert.deepEqual(detail.data.tasks.body.items.map(item=>item.id),['task-first','task-second']);
  assert.equal(detail.data.tasks.body.nextCursor,null);
});
