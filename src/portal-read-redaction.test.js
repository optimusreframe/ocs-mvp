import test from 'node:test';
import { completePortalDocumentDownload } from './portal-document-download.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const portalView = await readFile(new URL('./portal-demo-access-view.js', import.meta.url), 'utf8');
const portalSurface = await readFile(new URL('./portal-preview-surface.js', import.meta.url), 'utf8');
function bodyOf(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(start, -1, `missing source marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing source marker: ${endMarker}`);
  return source.slice(start, end);
}

test('portal production and customer content gates use hidden state instead of inline display styles',()=>{
  const portal=portalView.match(/export function renderDemoPortalAccess\(context\) \{[\s\S]*$/)?.[0]||'';
  assert.match(portal,/if\(item\)item\.hidden=true/);
  assert.match(portal,/if\(item\)item\.hidden=false/);
  assert.match(portal,/if\(item\)item\.hidden=!visible/);
  assert.doesNotMatch(portal,/item\.style\.(?:setProperty|removeProperty)\('display'/);
});

test('Customer shell and claim actions stay redacted until an authorized claim is selected',()=>{
  assert.match(portalSurface,/const hideCustomerShell = apiEnabled === true && role === 'Customer'/);
  assert.match(portalSurface,/querySelectorAll\('\.screenhead, \.clientframe, \.mobilepreview, \.full-demo-records'\)/);
  const renderer=bodyOf('function renderLocalDemoPortalRequests()', 'function redactLocalStaffPortalInboxAfterDeniedRead(');
  assert.match(renderer,/const selectedClaim=localPortalRequests\.claims\.find\(claim=>claim\.id===localPortalRequests\.claimId\)/);
  assert.match(renderer,/if\(!selectedClaim\)\{portalRequestAttempts\.clear\(\);localPortalRequests\.welcome=null;localPortalRequests\.welcomeLanguage='';localPortalRequests\.appointments=\[\];[\s\S]*?localPortalRequests\.items=\[\];localPortalRequests\.nextCursor=null/);
  assert.match(renderer,/if\(!selectedClaim\)\{const empty=document\.createElement\('p'\);[\s\S]*?Selecciona un claim disponible para mostrar información del Portal/);
  assert.match(renderer,/requestForm\.hidden=!selectedClaim/);
  assert.match(renderer,/appointmentsSection\.hidden=!selectedClaim/);
  assert.match(renderer,/Selecciona un claim para revisar las solicitudes\./);
});

test('portal session expiry clears all claims and request data before returning to login', () => {
  const helper = bodyOf('function redactLocalPortalAfterDeniedRead(', 'async function loadLocalDemoPortalRequests(');
  const logout = bodyOf('const runPortalLogout=createSharedAsyncOperation(', 'function installPortalPolicyRevalidation(');
  assert.match(helper, /error\?\.status===401\)\{portalAuthRestoreAttempted=true;void closeLocalPortalSession\(\{expired:true\}\)\.catch\(\(\)=>\{\}\);return\}/);
  assert.match(logout, /portalDemoLogoutPending=true;portalDemoLogoutInProgress=true;portalDemoLoginError=expired\?'La sesión venció; cerrando el acceso del Portal…'/);
  assert.ok(logout.indexOf('portalDemoLogoutPending=true')<logout.indexOf("await localPortalApiRequest('/v1/auth/portal/logout'"),'the login form remains hidden until cookie revocation completes');
  assert.match(logout, /portalDemoLoginError=logoutError\?'No se pudo confirmar el cierre de sesión\.[\s\S]*?expired\?'La sesión del Portal venció; vuelve a validar tu identidad\.'/);
});

test('authenticated customer actions follow only the selected Portal claim and logout clears its selection',()=>{
  const currentClaim=bodyOf('function currentPortalClaimId()', 'function currentPortalLanguageScope(');
  const clear=bodyOf('function clearLocalDemoPortalRequestState()', 'function redactLocalPortalAfterDeniedRead(');
  const logout=bodyOf('const runPortalLogout=createSharedAsyncOperation(', 'function installPortalPolicyRevalidation(');
  assert.match(currentClaim,/if\(state\.roleDemo==='Customer'&&portalDemoAuthenticated\)return localPortalRequests\.claimId\|\|''/);
  assert.match(clear,/localPortalRequests\.claimId=''/);
  assert.match(logout,/portalDemoAuthenticated=false;[\s\S]*?clearLocalDemoPortalRequestState\(\)/);
  assert.match(source,/function renderPortalDocuments\(\)[\s\S]*?visiblePortalDocuments\(state\.documents,currentPortalClaimId\(\)\)/);
  assert.match(source,/function openPortalAssistantDemo\(\)[\s\S]*?const claimId=currentPortalClaimId\(\)/);
  assert.match(source,/const claimId=currentPortalClaimId\(\);\s*if\(!claimId\)\{toast\('Espera a que el Portal confirme un claim disponible\.'\);return\}/);
});

test('Portal restore validates the synthetic session before clearing caches or reading claims',()=>{
  const restore=bodyOf('async function restoreLocalPortalSession()', 'async function retryLocalPortalWelcome(');
  assert.match(restore,/const result=await localPortalApiRequest\('\/v1\/auth\/portal\/session'\)/);
  assert.match(restore,/isConfirmedSyntheticPortalSession\(result\.body\)/);
  assert.match(source,/import \{ isConfirmedSyntheticPortalSession \} from '\.\/portal-session-status\.js'/);
  const clear=restore.indexOf('clearLocalDemoPortalRequestState()');
  const authenticate=restore.indexOf('portalDemoAuthenticated=true');
  const readClaims=restore.indexOf('loadLocalDemoPortalRequests({refreshClaims:true})');
  assert.ok(clear>=0&&authenticate>clear&&readClaims>authenticate,'session content is validated before any Portal claim projection is restored');
  const scope=bodyOf('function currentPortalAgencyId()', 'function currentPortalLanguageForClaim(');
  assert.match(scope,/return state\.roleDemo==='Customer'\?LOCAL_PORTAL_DEMO_AGENCY_ID/);
  assert.match(source,/portalLanguageScope\(\{ agencyId: currentPortalAgencyId\(\), claimId:/);
});

test('demo reset clears remembered navigation scopes before reload',()=>{
  const start=source.indexOf("if (event.target.closest('#resetDemo'))");
  const reset=source.slice(start,source.indexOf('const trigger = event.target.closest',start));
  assert.match(reset,/clearDemoStateStorage\(storage, DEMO_STORAGE_KEYS\)/);
  assert.match(reset,/window\.ocsClearLastScreen\?\.\(\);\s*window\.location\.reload\(\)/);
});

test('a claim-specific 404 clears portal claims and requests after a relationship or visibility change',()=>{
  const helper=bodyOf('function redactLocalPortalAfterDeniedRead(', 'async function loadLocalDemoPortalRequests(');
  const loader=bodyOf('async function loadLocalDemoPortalRequests(', 'async function loadMoreLocalDemoPortalClaims(');
  const more=bodyOf('async function loadMoreLocalDemoPortalRequests(', 'async function closeLocalPortalSession(');
  assert.match(helper,/if\(scope==='claims'\)\{clearLocalDemoPortalRequestState\(\);localPortalRequests\.error=error\?\.status===404\?/);
  assert.match(loader,/\[401,403,404\]\.includes\(welcomeError\.status\)/);
  assert.match(loader,/\[401,403,404\]\.includes\(error\.status\)\)\{redactLocalPortalAfterDeniedRead\(error\.status===404\?'claims':readScope,error\)/);
  assert.match(more,/\[401,403,404\]\.includes\(error\.status\)\)\{redactLocalPortalAfterDeniedRead\(error\.status===404\?'claims':'requests',error\)/);
});

test('disabled Portal progress skips Welcome loading and hides claim details in the selector',()=>{
  const loader=bodyOf('async function loadLocalDemoPortalRequests(', 'async function loadMoreLocalDemoPortalClaims(');
  const renderer=bodyOf('function renderLocalDemoPortalRequests()', 'function redactLocalStaffPortalInboxAfterDeniedRead(');
  assert.match(renderer,/data-portal-request-refresh/);
  assert.match(renderer,/loadLocalDemoPortalRequests\(\{refreshClaims:true,requestedClaimId:localPortalRequests\.claimId\}\)/);
  assert.match(renderer,/refresh\.disabled=localPortalRequests\.loading/);
  assert.match(loader,/if\(refreshClaims\)\{localPortalRequests\.claims=\[\];localPortalRequests\.claimsCursor=null;localPortalRequests\.claimsMoreBusy=false;localPortalRequests\.claimsPageError='';localPortalRequests\.appointments=\[\];localPortalRequests\.appointmentsCursor=null;localPortalRequests\.appointmentsMoreBusy=false;localPortalRequests\.appointmentsPageError='';localPortalRequests\.appointmentsError='';localPortalRequests\.items=\[\];localPortalRequests\.welcome=null;localPortalRequests\.welcomeLanguage='';localPortalRequests\.welcomeError='';localPortalRequests\.visibility=null;localPortalRequests\.loaded=false\}/);
  assert.match(loader,/if\(localPortalRequests\.visibility\?\.progress!==false\)\{try\{const welcome=/);
  assert.match(renderer,/localPortalRequests\.visibility\?\.progress===false\?`\$\{claimDisplayReference\(claim\)\} · DEMO`/);
  assert.match(renderer,/if\(localPortalRequests\.visibility\?\.progress!==false\)\{const summary=/);
});

test('changing Portal claims clears the prior claim projection before rendering the new claim',()=>{
  const loader=bodyOf('async function loadLocalDemoPortalRequests(', 'async function loadMoreLocalDemoPortalClaims(');
  assert.match(loader,/if\(requestedClaimId!==previousClaimId\)\{portalRequestAttempts\.clear\(\);localPortalRequests\.claimId='';localPortalRequests\.appointments=\[\];localPortalRequests\.appointmentsCursor=null;localPortalRequests\.appointmentsMoreBusy=false;localPortalRequests\.appointmentsPageError='';localPortalRequests\.appointmentsError='';localPortalRequests\.items=\[\];localPortalRequests\.welcome=null/);
  const selected=loader.indexOf('localPortalRequests.claimId=claim.id;');
  const visible=loader.indexOf('renderLocalDemoPortalRequests();',selected);
  const nextRead=loader.indexOf('localPortalApiRequest(`/v1/portal/claims/${encodeURIComponent(claim.id)}/welcome?language=',selected);
  assert.ok(selected>=0&&visible>selected&&nextRead>visible,'the new authorized selection renders before its asynchronous Welcome read');
});

test('switching Portal language during an in-flight read retries Welcome in the newly selected language',()=>{
  const loader=bodyOf('async function loadLocalDemoPortalRequests(', 'async function loadMoreLocalDemoPortalClaims(');
  assert.match(loader,/const requestedWelcomeLanguage=currentPortalLanguageForClaim\(claim\.id\);const requestedLanguageScope=currentPortalLanguageScope\(claim\.id\)/);
  assert.match(loader,/welcome\?language=\$\{encodeURIComponent\(requestedWelcomeLanguage\)\}/);
  assert.match(loader,/portalLanguageRequestIsCurrent\(requestedLanguageScope,currentPortalLanguageScope\(claim\.id\),requestedWelcomeLanguage,currentPortalLanguageForClaim\(claim\.id\)\)/);
  assert.match(loader,/localPortalRequests\.welcomeLanguage!==desiredLanguage\)void loadLocalDemoPortalRequests\(\{preserveMessage:true,requestedClaimId:localPortalRequests\.claimId\}\)/);
});

test('a late Welcome failure after Portal logout cannot write an error or trigger the requests read',()=>{
  const loader=bodyOf('async function loadLocalDemoPortalRequests(', 'async function loadMoreLocalDemoPortalClaims(');
  const welcomeCatch=loader.indexOf('catch(welcomeError){');
  const requestsRead=loader.indexOf('/requests?limit=50',welcomeCatch);
  assert.ok(welcomeCatch>=0&&requestsRead>welcomeCatch);
  const catchBody=loader.slice(welcomeCatch,requestsRead);
  assert.match(catchBody,/if\(!isCurrentClaim\(claim\.id\)\|\|welcomeRequestToken!==localPortalRequests\.welcomeRequestToken\)return/);
});

test('Portal claim switching and refresh stay locked while a request submission is pending',()=>{
  const renderer=bodyOf('function renderLocalDemoPortalRequests()', 'function redactLocalStaffPortalInboxAfterDeniedRead(');
  assert.match(renderer,/claimSelect\.disabled=localPortalRequests\.loading\|\|localPortalRequests\.saving\|\|localPortalRequests\.claims\.length<2/);
  assert.match(renderer,/refresh\.disabled=localPortalRequests\.loading\|\|localPortalRequests\.saving/);
  assert.match(renderer,/localPortalRequests\.saving\?'Guardando solicitud…':'Actualizar portal'/);
});

test('portal refresh applies every server visibility category to the client surfaces',()=>{
  const loader=bodyOf('async function loadLocalDemoPortalRequests(', 'async function loadMoreLocalDemoPortalClaims(');
  const apply=bodyOf('function applyPortalVisibilityPreferences()', 'function renderPortalVisibilitySettings(');
  assert.match(loader,/if\(claims\.body\.visibility\)applyLocalPortalVisibilityPolicy\(claims\.body\.visibility\);applyPortalVisibilityPreferences\(\);if\(!isCurrentSession\(\)\)return/);
  assert.match(apply,/screen\.querySelectorAll\('\[data-portal-visibility\]'\)/);
  assert.match(apply,/card\.hidden=false/);
  assert.doesNotMatch(apply,/card\.hidden=preferences\.requests/);
  assert.match(apply,/resolvePortalRequestCategoryState\(preferences,previousCategory\)/);
  assert.match(source,/import \{ resolvePortalRequestCategoryState \} from '\.\/portal-request-category-policy\.js'/);
});

test('failed portal logout hides stale data and exposes only a revocation retry', () => {
  const logout = bodyOf('const runPortalLogout=createSharedAsyncOperation(', 'function installPortalPolicyRevalidation(');
  const renderer = portalView;
  assert.match(logout, /catch\(error\)\{logoutError=error\}/);
  assert.match(logout, /portalDemoAuthenticated=false;portalDemoPendingChallenge=null;portalDemoFirstFactorBody=null;portalDemoAvailableChannels=\[\];portalDemoDeliveryChannel='';portalDemoLogoutPending=true;portalDemoLogoutInProgress=true/);
  assert.ok(logout.indexOf('clearLocalDemoPortalRequestState();renderLocalDemoPortalRequests();renderDemoPortalAccess();')<logout.indexOf("await localPortalApiRequest('/v1/auth/portal/logout'"),'sensitive Portal state is hidden before the asynchronous revocation request');
  assert.match(logout, /portalDemoLogoutPending=Boolean\(logoutError\);portalDemoLogoutInProgress=false/);
  assert.match(logout, /if\(logoutError\)throw logoutError/);
  assert.match(renderer, /if\(context\.portalDemoLogoutPending\)\{modes\.hidden=true;form\.hidden=true;credentialsPanel\.hidden=true/);
  assert.match(renderer, /retry\.dataset\.portalDemoLogoutRetry=''/);
  assert.match(renderer, /retry\.disabled=context\.portalDemoLogoutInProgress/);
  assert.match(renderer, /el API local no confirmó la revocación de la sesión/);
});

test('denied portal document downloads redact claim data before reporting a generic download failure', () => {
  const download = bodyOf('async function downloadLocalPortalDocument(', 'async function restoreLocalPortalSession(');
  assert.match(download, /completePortalDocumentDownload\(response/);
  assert.match(download,/capturePortalSessionReadScope\(\{requestToken,sessionGeneration:portalAuthEpoch\.snapshot\(\),agencyId:currentPortalAgencyId\(\),role:state\.roleDemo,authenticated:portalDemoAuthenticated\}\)/);
  assert.match(download,/portalClaimReadScopeIsCurrent\(scope,currentScope\(\),claimId,localPortalRequests\.claimId\)/);
  assert.match(download,/claim\.documents\?\.some\(item=>item\.id===documentRecord\.id&&item\.version===documentVersion\)/);
  assert.match(download,/if\(!isCurrent\(\)\)return;\s*const outcome=/,'a response from a previous Portal view cannot continue to byte consumption');
  assert.match(download,/isCurrent\}\);/,'the helper rechecks the Portal session around the asynchronous blob read');
  assert.match(download, /redact:\(error\)=>redactLocalPortalAfterDeniedRead\('claims',error\)/);
  assert.match(download, /credentials:'same-origin',cache:'no-store',redirect:'error'/);
  assert.match(download,/catch\(error\)\{if\(isCurrent\(\)\)/,'stale failures cannot overwrite the next Portal session');
  assert.match(download, /No se pudo descargar el documento publicado en el portal demo/);
});

test('401/403/404 document responses redact before reading or downloading bytes', async () => {
  for (const status of [401,403,404]) {
    const events=[];
    const response={ok:false,status,async blob(){events.push('blob');return 'private-bytes'}};
    const outcome=await completePortalDocumentDownload(response,{fileName:'private.pdf',download:()=>events.push('download'),redact:(error)=>events.push(`redact:${error.status}`)});
    assert.deepEqual(outcome,{status:'denied'});
    assert.deepEqual(events,[`redact:${status}`]);
  }
});

test('authorized document response downloads its blob and unrelated failures never read it', async () => {
  const events=[];
  const success={ok:true,status:200,async blob(){events.push('blob');return 'approved-bytes'}};
  assert.deepEqual(await completePortalDocumentDownload(success,{fileName:'approved.pdf',download:(blob,name)=>events.push(`download:${blob}:${name}`),redact:()=>events.push('redact')}),{status:'downloaded'});
  assert.deepEqual(events,['blob','download:approved-bytes:approved.pdf']);
  const failed={ok:false,status:500,async blob(){events.push('unexpected-blob')}};
  await assert.rejects(completePortalDocumentDownload(failed,{fileName:'x.pdf',download:()=>events.push('unexpected-download'),redact:()=>events.push('unexpected-redact')}),/500/);
  assert.deepEqual(events,['blob','download:approved-bytes:approved.pdf']);
});

test('portal document bytes are discarded if the session, claim, or document changes before or after reading', async () => {
  for(const staleAt of ['before-read','after-read']){
    const events=[];let current=staleAt==='after-read';
    const response={ok:true,status:200,async blob(){events.push('blob');if(staleAt==='after-read')current=false;return 'private-bytes'}};
    const result=await completePortalDocumentDownload(response,{fileName:'private.pdf',isCurrent:()=>current,download:()=>events.push('download'),redact:()=>events.push('redact')});
    assert.deepEqual(result,{status:'stale'});
    assert.deepEqual(events,staleAt==='before-read'?[]:['blob']);
  }
});

test('a denied late Portal download cannot redact a new session after claim context changes', async () => {
  for (const status of [401,403,404]) {
    const events=[];
    const outcome=await completePortalDocumentDownload({ok:false,status},{fileName:'private.pdf',isCurrent:()=>false,download:()=>events.push('download'),redact:()=>events.push('redact')});
    assert.deepEqual(outcome,{status:'denied'});
    assert.deepEqual(events,[]);
  }
});

test('denied portal claim reads redact claims, requests, visibility and in-flight pages', () => {
  const helper = bodyOf('function redactLocalPortalAfterDeniedRead(', 'async function loadLocalDemoPortalRequests(');
  const loader = bodyOf('async function loadLocalDemoPortalRequests(', 'async function loadMoreLocalDemoPortalClaims(');
  const claimsMore = bodyOf('async function loadMoreLocalDemoPortalClaims(', 'async function loadMoreLocalDemoPortalRequests(');
  assert.match(helper, /if\(scope==='claims'\)\{clearLocalDemoPortalRequestState\(\)/);
  assert.match(loader, /let readScope=refreshClaims\|\|!localPortalRequests\.claims\.length\?'claims':'requests'/);
  assert.match(loader, /if\(\[401,403,404\]\.includes\(error\.status\)\)\{redactLocalPortalAfterDeniedRead\(error\.status===404\?'claims':readScope,error\);return\}/);
  assert.match(claimsMore, /if\(\[401,403\]\.includes\(error\.status\)\)\{redactLocalPortalAfterDeniedRead\('claims',error\);return\}/);
});

test('denied request reads and request pagination clear cached request content and hide that category', () => {
  const helper = bodyOf('function redactLocalPortalAfterDeniedRead(', 'async function loadLocalDemoPortalRequests(');
  const loader = bodyOf('async function loadLocalDemoPortalRequests(', 'async function loadMoreLocalDemoPortalClaims(');
  const more = bodyOf('async function loadMoreLocalDemoPortalRequests(', 'async function closeLocalPortalSession(');
  assert.match(helper, /localPortalRequests\.items=\[\];localPortalRequests\.nextCursor=null/);
  assert.match(helper, /localPortalRequests\.visibility=\{\.\.\.\(localPortalRequests\.visibility\|\|\{\}\),requests:false\}/);
  assert.match(loader, /readScope='requests'/);
  assert.match(more, /redactLocalPortalAfterDeniedRead\(error\.status===404\?'claims':'requests',error\)/);
});

test('portal request and appointment submissions ignore stale responses after logout, role or claim changes', () => {
  const submit = bodyOf('const syncAppointmentFields=()=>', "retry.addEventListener('click'");
  assert.match(submit, /const claimId=localPortalRequests\.claimId;const operationToken=\+\+localPortalRequests\.requestToken/);
  assert.match(submit,/capturePortalSessionReadScope\(\{requestToken:operationToken,sessionGeneration:portalAuthEpoch\.snapshot\(\),agencyId:currentPortalAgencyId\(\),role:state\.roleDemo,authenticated:portalDemoAuthenticated\}\)/);
  assert.match(submit,/portalSessionReadScopeIsCurrent\(sessionScope,currentScope\(\)\)&&isCurrentPortalRequestSubmission/);
  assert.match(submit, /if\(!isCurrent\(\)\)return;portalRequestAttempts\.clear\(\);form\.reset\(\)/);
  assert.match(submit, /portalRequestAttempts\.get\(claimId,payload\)/);
  assert.match(submit, /if\(!isCurrent\(\)\)return;if\(\[401,403,404\]\.includes\(requestError\.status\)\)\{redactLocalPortalAfterDeniedRead\(requestError\.status===404\?'claims':'requests',requestError\);return\}/);
  assert.match(submit, /finally\{if\(isCurrent\(\)\)\{localPortalRequests\.saving=false;renderLocalDemoPortalRequests\(\)\}\}/);
});

test('staff portal inbox clears denied claim/request pages and implements its visible claims pager', () => {
  const helper = bodyOf('function redactLocalStaffPortalInboxAfterDeniedRead(', 'async function loadMoreLocalStaffPortalClaims(');
  const claimsMore = bodyOf('async function loadMoreLocalStaffPortalClaims(', 'function redactLocalMitigationPortalAfterDeniedRead(');
  const inbox = bodyOf('async function loadLocalStaffPortalInbox(', 'function renderLocalStaffPortalInbox(');
  assert.match(helper, /localPortalInbox\.requestToken\+\+;localPortalInbox\.loading=false;localPortalInbox\.moreBusy=false/);
  assert.match(helper, /if\(scope==='claims'\)\{localPortalInbox\.claims=\[\];localPortalInbox\.claimsCursor=null/);
  assert.match(helper, /else\{localPortalInbox\.items=\[\];localPortalInbox\.nextCursor=null/);
  assert.match(claimsMore, /async function loadMoreLocalStaffPortalClaims\(\)/);
  assert.match(claimsMore, /redactLocalStaffPortalInboxAfterDeniedRead\('claims',error\)/);
  assert.match(inbox, /let readScope=refreshClaims\|\|!localPortalInbox\.claims\.length\?'claims':'requests'/);
  assert.match(inbox, /redactLocalStaffPortalInboxAfterDeniedRead\(readScope,error\)/);
});

test('mitigation partner portal redacts denied work orders and request pages', () => {
  const helper = bodyOf('function redactLocalMitigationPortalAfterDeniedRead(', 'async function loadLocalMitigationPortal(');
  const initial = bodyOf('async function loadLocalMitigationPortal(', 'async function loadMoreLocalMitigationPortalClaims(');
  const claims = bodyOf('async function loadMoreLocalMitigationPortalClaims(', 'async function loadMoreLocalMitigationPortalRequests(');
  const requests = bodyOf('async function loadMoreLocalMitigationPortalRequests(', 'function renderLocalMitigationPortal(');
  assert.match(helper, /localMitigationPortal\.requestToken\+\+;localMitigationPortal\.loading=false/);
  assert.match(helper, /if\(scope==='claims'\)\{localMitigationPortal\.claims=\[\];localMitigationPortal\.claimsCursor=null/);
  assert.match(initial, /redactLocalMitigationPortalAfterDeniedRead\(readScope,error\)/);
  assert.match(claims, /redactLocalMitigationPortalAfterDeniedRead\('claims',error\)/);
  assert.match(requests, /redactLocalMitigationPortalAfterDeniedRead\('requests',error\)/);
});

test('staff mitigation inbox clears denied claims, requests and linked shares', () => {
  const helper = bodyOf('function redactLocalStaffMitigationInboxAfterDeniedRead(', 'async function loadLocalStaffMitigationInbox(');
  const initial = bodyOf('async function loadLocalStaffMitigationInbox(', 'async function loadMoreLocalStaffMitigationClaims(');
  const claims = bodyOf('async function loadMoreLocalStaffMitigationClaims(', 'async function loadMoreLocalStaffMitigationRequests(');
  const requests = bodyOf('async function loadMoreLocalStaffMitigationRequests(', 'function renderLocalStaffMitigationInbox(');
  assert.match(helper, /localMitigationInbox\.requestToken\+\+;localMitigationInbox\.loading=false/);
  assert.match(helper, /localMitigationShares\.items=\[\];localMitigationShares\.nextCursor=null/);
  assert.match(helper, /localMitigationShares\.loaded=true;localMitigationShares\.error=/);
  assert.match(initial, /redactLocalStaffMitigationInboxAfterDeniedRead\(readScope,error\)/);
  assert.match(claims, /redactLocalStaffMitigationInboxAfterDeniedRead\('claims',error\)/);
  assert.match(requests, /redactLocalStaffMitigationInboxAfterDeniedRead\('requests',error\)/);
});

test('mitigation share reads and pagination clear cached partner access after a denial', () => {
  const helper = bodyOf('function redactLocalStaffMitigationSharesAfterDeniedRead(', 'async function loadLocalStaffMitigationShares(');
  const loader = bodyOf('async function loadLocalStaffMitigationShares(', 'async function loadMoreLocalStaffMitigationPartners(');
  const more = bodyOf('async function loadMoreLocalStaffMitigationPartners(', 'async function mutateLocalMitigationShare(');
  assert.match(helper, /localMitigationShares\.requestToken\+\+;localMitigationShares\.items=\[\];localMitigationShares\.nextCursor=null/);
  assert.match(helper, /localMitigationShares\.loaded=true;localMitigationShares\.error=/);
  assert.match(loader, /redactLocalStaffMitigationInboxAfterDeniedRead\('claims',error\)/);
  assert.match(loader, /redactLocalStaffMitigationSharesAfterDeniedRead\(error\)/);
  assert.match(more, /redactLocalStaffMitigationSharesAfterDeniedRead\(error\)/);
});
