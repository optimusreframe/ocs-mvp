import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSafeStderrReporter, createSafeStdoutAccessReporter, reportAccessEventSafely, reportInternalErrorSafely, sanitizeAccessEvent, sanitizeInternalErrorEvent } from '../error-reporting.js';
import { templateSourceHttpError, templateBindingHttpError } from '../documents/template-source-http.js';
import { TemplateSourceAssetError } from '../documents/template-source-assets.js';
import { TemplateSourceBindingError } from '../documents/template-source-bindings.js';

test('source HTTP error choices never forward private exception details or prototype keys', () => {
  const canary = 'SYNTHETIC-PRIVATE-ERROR-CANARY';
  const failure = (status, message) => Object.assign(new Error(message), { statusCode: status });
  for (const [translate, ErrorClass, known] of [[templateSourceHttpError, TemplateSourceAssetError, 'SOURCE_ASSET_DENIED'], [templateBindingHttpError, TemplateSourceBindingError, 'SOURCE_BINDING_DENIED']]) {
    for (const code of [known, canary, '__proto__', 'constructor', 'toString']) {
      const error = new ErrorClass(code);
      error.message = error.stack = error.detail = canary;
      assert.throws(() => translate(error, failure), result => result.statusCode === (code === known ? 403 : 503) && !result.message.includes(canary));
    }
    const unexpected = new Error(canary);
    assert.throws(() => translate(unexpected, failure), result => result === unexpected, 'unexpected exceptions remain internal and reach the safe global handler');
  }
});

const serverRoot=fileURLToPath(new URL('../',import.meta.url));
const workspaceRoot=fileURLToPath(new URL('../../',import.meta.url));
const runtimeSourceRoots=[serverRoot,...['src','packages','scripts'].map((root)=>path.join(workspaceRoot,root))];

function sourceFiles(directory){
  return readdirSync(directory,{withFileTypes:true}).flatMap((entry)=>{
    const file=path.join(directory,entry.name);
    if(entry.isDirectory())return sourceFiles(file);
    return entry.isFile()&&file.endsWith('.js')&&!file.endsWith('.test.js')?[file]:[];
  });
}

function rawExceptionOutput(source){
  const outputCall=/(?:process\.(?:stdout|stderr)\.write|console\.[A-Za-z_$][A-Za-z0-9_$]*|logger\.[A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
  const aliases=new Set(['error','err','cause','exception','failure','caught','thrown','reason','e']);
  for(const match of source.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)/g))aliases.add(match[1]);
  const errorAlias=`(?:${[...aliases].join('|')})`;
  const unsafeError=new RegExp(`\\b[A-Za-z_$][A-Za-z0-9_$]*\\.(?:message|stack)\\b|JSON\\.stringify\\s*\\(\\s*${errorAlias}\\s*\\)|\\$\\{\\s*${errorAlias}\\s*\\}|\\(\\s*${errorAlias}\\s*\\)|[,:\\[]\\s*${errorAlias}\\b|\\b${errorAlias}(?=\\s*[),}\\]])`,'i');
  const findings=[];let match;
  while((match=outputCall.exec(source))){
    const semicolon=source.indexOf(';',match.index);
    const end=semicolon<0?Math.min(source.length,match.index+2000):Math.min(semicolon,match.index+2000);
    const callSource=source.slice(match.index,end).replace(/\b(?:formatSafeOperationalFailure|safeOperationalErrorCode)\s*\([^)]*\)/g,'');
    const unsafe=callSource.match(unsafeError);
    if(unsafe){
      const line=source.slice(0,match.index).split('\n').length;
      findings.push({line,expression:unsafe[0]});
    }
  }
  return findings;
}

function interpolatedErrorMessages(source){
  const messageCall=/(?:\bfail|new\s+DomainError)\(\s*(?:\d+|'[^']+'|"[^"]+")\s*,\s*`([^`]*)`/gs;
  return [...source.matchAll(messageCall)].map((match)=>match[1]).filter((message)=>message.includes('${'));
}

function callArgumentLists(source,callPattern){
  const findings=[];let match;
  while((match=callPattern.exec(source))){
    const args=[];let cursor=callPattern.lastIndex,start=cursor,paren=1,bracket=0,brace=0,quote=null,escaped=false;
    for(;cursor<source.length;cursor++){
      const char=source[cursor];
      if(quote){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char===quote)quote=null;continue}
      if(char==='\''||char==='"'||char==='`'){quote=char;continue}
      if(char==='(')paren++;else if(char===')'){paren--;if(paren===0){args.push(source.slice(start,cursor).trim());break}}
      else if(char==='[')bracket++;else if(char===']')bracket--;
      else if(char==='{')brace++;else if(char==='}')brace--;
      else if(char===','&&paren===1&&bracket===0&&brace===0){args.push(source.slice(start,cursor).trim());start=cursor+1}
    }
    callPattern.lastIndex=cursor+1;
    findings.push(args);
  }
  return findings;
}

function nonliteralErrorArguments(source){
  return callArgumentLists(source,/(?:\bfail|new\s+DomainError)\s*\(/g)
    .map((args)=>args[1]).filter((message)=>message&&!['\'','"','`'].includes(message[0])).map((message)=>message.replace(/\s+/g,' '));
}

test('internal error events retain only server correlation, method, and a closed failure code', () => {
  const requestId = '11111111-1111-4111-8111-111111111111';
  const canary = 'SYNTHETIC-PRIVATE-CANARY';
  const safe = sanitizeInternalErrorEvent({
    eventType: 'api.request_failed', requestId, method: 'post', failureCode: 'internal_error', route: `/v1/${canary}`,
    body: canary, error: canary, email: canary, query: canary,
  });
  assert.deepEqual(safe, { eventType: 'api.request_failed', requestId, method: 'POST', failureCode: 'internal_error' });
  assert.equal(JSON.stringify(safe).includes(canary), false);
  assert.equal(sanitizeInternalErrorEvent({ eventType: 'api.request_failed', requestId: canary, method: 'GET', failureCode: 'internal_error', route: '/v1/claims' }), null);
  assert.equal(sanitizeInternalErrorEvent({ eventType: 'api.request_failed', requestId, method: 'GET', failureCode: canary }), null);
  assert.equal(sanitizeInternalErrorEvent({ eventType: 'api.request_failed', requestId, method: 'GET', route: '/v1/claims' }), null);
  assert.equal(sanitizeInternalErrorEvent({ eventType: canary, requestId, method: 'GET', failureCode: 'internal_error' }), null);
});

test('internal error reporting contains both synchronous and asynchronous sink failures', async () => {
  const event = { eventType: 'api.request_failed', requestId: '11111111-1111-4111-8111-111111111111', method: 'POST', failureCode: 'database_unavailable', route: '/v1/example' };
  assert.doesNotThrow(() => reportInternalErrorSafely(() => { throw new Error('synthetic sync failure'); }, event));
  assert.doesNotThrow(() => reportInternalErrorSafely(() => Promise.reject(new Error('synthetic async failure')), event));
  await new Promise((resolve) => setImmediate(resolve));
});

test('default stderr reporter writes one safe JSON line and discards unapproved fields', () => {
  const lines = [];
  const reporter = createSafeStderrReporter((line) => lines.push(line));
  reporter({
    eventType: 'api.request_failed',
    requestId: '11111111-1111-4111-8111-111111111111',
    method: 'post',
    failureCode: 'database_unavailable',
    route: '/v1/private-client',
    error: 'SYNTHETIC-PRIVATE-CANARY',
    body: 'SYNTHETIC-PRIVATE-CANARY',
  });
  reporter({ eventType: 'unreviewed.event', requestId: 'bad', method: 'GET' });
  assert.deepEqual(lines, ['{"eventType":"api.request_failed","method":"POST","failureCode":"database_unavailable"}\n']);
  assert.equal(lines.join('').includes('11111111-1111-4111-8111-111111111111'), false,
    'the default process log sink must not expose a request ID that can join to an audit object');
  assert.doesNotThrow(() => createSafeStderrReporter(() => { throw new Error('synthetic stderr failure'); })({
    eventType: 'api.request_failed', requestId: '11111111-1111-4111-8111-111111111111', method: 'GET',
  }));
});

test('access events allow only a server correlation ID, method, status, and bounded duration', () => {
  const canary = 'SYNTHETIC-PRIVATE-ACCESS-CANARY';
  const safe = sanitizeAccessEvent({
    eventType: 'api.response_completed', requestId: '11111111-1111-4111-8111-111111111111',
    method: 'get', statusCode: 200, durationMs: 12.345, route: `/v1/claims/${canary}`,
    url: `/?q=${canary}`, query: canary, body: canary, actorId: canary, agencyId: canary, claimId: canary,
  });
  assert.deepEqual(safe, {
    eventType: 'api.response_completed', requestId: '11111111-1111-4111-8111-111111111111',
    method: 'GET', statusCode: 200, durationMs: 12.35,
  });
  for (const event of [
    { eventType: 'api.response_completed', requestId: 'bad', method: 'GET', statusCode: 200, durationMs: 1 },
    { eventType: 'api.response_completed', requestId: '11111111-1111-4111-8111-111111111111', method: 'TRACE', statusCode: 200, durationMs: 1 },
    { eventType: 'api.response_completed', requestId: '11111111-1111-4111-8111-111111111111', method: 'GET', statusCode: 700, durationMs: 1 },
    { eventType: 'api.response_completed', requestId: '11111111-1111-4111-8111-111111111111', method: 'GET', statusCode: 200, durationMs: Infinity },
  ]) assert.equal(sanitizeAccessEvent(event), null);
});

test('stdout access reporter and wrapper contain sink failures and discard caller fields', async () => {
  const lines = [];
  const requestId = '11111111-1111-4111-8111-111111111111';
  const reporter = createSafeStdoutAccessReporter((line) => lines.push(line));
  reportAccessEventSafely(reporter, {
    eventType: 'api.response_completed', requestId, method: 'POST', statusCode: 201, durationMs: 1.5,
    url: '/v1/private?token=SYNTHETIC-CANARY', body: 'SYNTHETIC-CANARY',
  });
  assert.deepEqual(lines, ['{"eventType":"api.response_completed","method":"POST","statusCode":201,"durationMs":1.5}\n']);
  assert.equal(lines.join('').includes(requestId), false, 'default access logs omit the audit-linkable correlation ID');
  assert.doesNotThrow(() => createSafeStdoutAccessReporter(() => { throw new Error('synthetic stdout failure'); })({
    eventType: 'api.response_completed', requestId, method: 'GET', statusCode: 500, durationMs: 2,
  }));
  assert.doesNotThrow(() => reportAccessEventSafely(() => Promise.reject(new Error('synthetic async access sink failure')), {
    eventType: 'api.response_completed', requestId, method: 'GET', statusCode: 500, durationMs: 2,
  }));
  await new Promise((resolve) => setImmediate(resolve));
});

test('an explicitly injected reporter retains validated request correlation for an approved private sink', () => {
  const events = [];
  const requestId = '11111111-1111-4111-8111-111111111111';
  reportInternalErrorSafely((event) => events.push(event), {
    eventType: 'api.request_failed', requestId, method: 'GET', failureCode: 'internal_error',
  });
  reportAccessEventSafely((event) => events.push(event), {
    eventType: 'api.response_completed', requestId, method: 'GET', statusCode: 500, durationMs: 1,
  });
  assert.equal(events.length, 2);
  assert.deepEqual(events.map((event) => event.requestId), [requestId, requestId]);
});

test('runtime log sinks never interpolate raw exception messages, stacks, or serialized errors',()=>{
  for(const file of runtimeSourceRoots.flatMap(sourceFiles)){
    const findings=rawExceptionOutput(readFileSync(file,'utf8'));
    assert.deepEqual(findings,[],`${path.relative(workspaceRoot,file)}:${findings.map(({line})=>line).join(',')} must not log raw exception details`);
  }
});

test('Fastify request logging stays disabled so URLs, query strings, and request payloads are not emitted by default',()=>{
  const source=readFileSync(path.join(serverRoot,'app.js'),'utf8');
  assert.match(source,/Fastify\(\s*\{\s*logger\s*:\s*false\b/,
    'API construction must keep Fastify request logging disabled; operational logging uses the reviewed safe reporters');
});

test('server log sink guard detects raw exception fields across multiline calls',()=>{
  for(const unsafe of [
    `process.stderr.write(\n  JSON.stringify({\n    message: err.message,\n  })\n);`,
    `console.error(\n  { cause: error.stack }\n);`,
    `logger.info(\n  JSON.stringify(cause)\n);`,
    `process.stderr.write(\n  exception.message\n);`,
    `console.warn(\n  caught.stack\n);`,
    `console.info(\n  e.message\n);`,
    `logger.fatal(\n  exception.stack\n);`,
    `logger.error(\n  JSON.stringify(e)\n);`,
    `console.error(\n  error\n);`,
    `logger.warn(\n  { error: e }\n);`,
    `logger.error(\n  { details: exception }\n);`,
    'process.stderr.write(`failure: ${exception}`);',
    `console.info('worker failed', err);`,
    `try { run(); } catch (caughtError) { console.error('worker failed', caughtError); }`,
  ]) assert.notDeepEqual(rawExceptionOutput(unsafe),[]);
  assert.deepEqual(rawExceptionOutput(`process.stderr.write(\n  formatSafeOperationalFailure('worker', error)\n);`),[]);
});

test('dynamic API error messages stay within the reviewed interpolation inventory',()=>{
  const reviewed={
    'packages/ocs-domain/src/claims.js':['Field ${field} is required.'],
    'packages/ocs-domain/src/support-grants.js':[
      '${field} must be a valid identifier.',
      '${field} must be an ISO timestamp with a timezone.',
      '${field} must contain 10–500 characters.',
      '${field} must contain one or more supported capabilities.',
      '${field} contains a duplicate or unsupported capability.',
      '${field} requires claim.read when requesting activity or document access.',
    ],
    'packages/ocs-domain/src/ai-policy.js':[
      '${label} must be an object.',
      '${label} contains an unsupported option.',
      '${label}.${key} must be a boolean.',
      '${key} must be a whole number between 0 and ${maximum}.',
    ],
    'packages/ocs-domain/src/ai-usage.js':[
      '${label} contains unsupported fields.',
      '${label} must be a bounded non-negative integer.',
      '${field} must be a percentage from 0 to 100.',
    ],
    'packages/ocs-domain/src/import-preview.js':[
      'Import preview must contain between 1 and ${maxRows} rows.',
      'Import preview supports up to ${MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY} configured custom fields per entity.',
      'Import preview supports up to ${MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY} configured custom fields per entity.',
      'Source row ${index + 1} must be an object.',
    ],
    'packages/ocs-domain/src/import-sync-checkpoints.js':['${name} must be a bounded opaque token.'],
    'packages/ocs-domain/src/accounting-source-projection.js':[
      'The accounting source page must contain at most ${ACCOUNTING_SOURCE_PAGE_MAX_ROWS} rows.',
      'Accounting source row ${index + 1} is invalid.',
      'Accounting source row ${index + 1} has an invalid or duplicate reference.',
      'Accounting source row ${index + 1} has an invalid date.',
      'Accounting source row ${index + 1} has an invalid customer label.',
      'Accounting source row ${index + 1} has an invalid claim reference.',
      'Accounting source row ${index + 1} has an unsupported entry type.',
      'Accounting source row ${index + 1} has an invalid description.',
      'Accounting source row ${index + 1} has an invalid amount.',
      'Accounting source row ${index + 1} uses an unsupported currency.',
      'Accounting source row ${index + 1} has an invalid match state.',
    ],
    'packages/ocs-domain/src/custom-fields.js':[
      '${field} must contain supported agency roles only.',
      '${field} cannot contain duplicate roles.',
    ],
    'server/app.js':[
      '${label} association not found.',
      '${label} association not found.',
      'An entity can have at most ${MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY} active custom fields.',
      '${query.label} not found.',
      'Uploaded CSV row ${index+1} is invalid.',
      'Uploaded CSV row ${index+1} has an invalid number of mapped columns.',
      'Uploaded CSV row ${index+1} contains an unselected or invalid field.',
      'A linked ${group} record and its current version are required.',
      "Creating ${group} requires approved candidate fields: ${missing.join(', ')}.",
    ],
  };
  const observed={};
  for(const file of runtimeSourceRoots.flatMap(sourceFiles)){
    const messages=interpolatedErrorMessages(readFileSync(file,'utf8'));
    if(messages.length)observed[path.relative(workspaceRoot,file)]=messages;
  }
  assert.deepEqual(observed,reviewed,'new or changed interpolated errors require source review and a regression');
});

test('nonliteral error messages stay within reviewed forwarding helpers and fixed choices',async()=>{
  const reviewed={
    'packages/ocs-domain/src/claims.js':['message'],
    'packages/ocs-domain/src/automation-schedules.js':['message'],
    'packages/ocs-domain/src/automation-rules.js':['message'],
    'packages/ocs-domain/src/document-templates.js':['message'],
    'packages/ocs-domain/src/errors.js':['message'],
    'packages/ocs-domain/src/integration-inbox.js':['message'],
    'packages/ocs-domain/src/portal-delivery.js':['message','message','message'],
    'packages/ocs-domain/src/workflow-drafts.js':['message'],
    'server/app.js':["entityType==='client'?'Client not found.':'Claim not found.'","entityType==='client'?'Client not found.':'Claim not found.'"],
    // Local support fail(e,t,kind) is a UI state reducer; t is a generation
    // token, never an error message. Keep the four reviewed sites bounded.
    // Asset-history fail(status,parent) creates a fixed literal message.
    // The three booleans classify parent denial and never become message text.
    // Logo HTTP detail comes from a literal status/message map; unknown codes use a fixed fallback.
    'server/branding/logo-http.js':['detail'],
    'server/branding/logo-publication-http.js':['detail'],
    // The correction remaps 404 and forwards only reconciliation's reviewed fixed errors.
    'server/imports/provider-exception-correction.js':['message'],
    // Manual intake's fail(error,ticket) compares the generation before rendering fixed localized text.
    'src/staff-entry-manual-claim.js':Array(5).fill('ticket'),
    // The request reducer uses t as the view generation, never as error text.
    'src/mitigation-request-create-controller.js':Array(8).fill('t'),
    'src/staff-client-asset-history.js':['true','true','true'],
    'src/staff-support-controller.js':['t','t','t','t'],
    // Updater fail(e,n) uses n only as an epoch token, never text.
    'src/staff-support-updater.js':['n','n'],
  };
  const observed={};
  for(const file of runtimeSourceRoots.flatMap(sourceFiles)){
    const args=nonliteralErrorArguments(readFileSync(file,'utf8'));
    if(args.length)observed[path.relative(workspaceRoot,file)]=args;
  }
  assert.deepEqual(observed,reviewed,'nonliteral error messages need a reviewed safe source and bounded callsite');
  const reconciliation=readFileSync(path.join(workspaceRoot,'server/imports/provider-proposal-reconciliation.js'),'utf8');
  assert.deepEqual(callArgumentLists(reconciliation,/\bfail\s*\(/g),[
    ['404',"'The linked provider conversion was not found.'"],
    ['409',"'The linked provider conversion is inconsistent.'"],
    ['403',"'Mortgage visibility is required for this reconciliation.'"],
  ],'the reconciliation callback may receive only these fixed statuses and messages');
  const {agencyLogoHttpError}=await import('../branding/logo-http.js');
  const {AgencyLogoAssetError}=await import('../branding/logo-assets.js');
  const {agencyLogoPublicationHttpError}=await import('../branding/logo-publication-http.js');
  const {AgencyLogoPublicationError}=await import('../branding/logo-publication.js');
  for(const [map,Failure,detail] of [
    [agencyLogoHttpError,AgencyLogoAssetError,'The logo operation could not be completed.'],
    [agencyLogoPublicationHttpError,AgencyLogoPublicationError,'The logo publication operation could not be completed.']
  ]) {
    for(const code of ['PRIVATE synthetic failure','constructor']) {
      const original=new Failure(code);
      Object.defineProperty(original,'message',{get(){throw Error('Raw private error text accessed');}});
      assert.throws(()=>map(original,(status,text)=>Object.assign(Error(text),{status})),
        value=>value.status===503 && value.message===detail);
    }
  }
  const historySource=readFileSync(path.join(workspaceRoot,'src/staff-client-asset-history.js'),'utf8');
  assert.ok(historySource.includes("const fail=(status,parent=false)=>Object.assign(Error('Current asset history access could not be verified.'),{status,clientParentDenied:parent});"),'reviewed parent-denial helper must retain its literal message and bounded boolean metadata');
  const {createStaffSupportController}=await import('../../src/staff-support-controller.js');
  const {supportFixture,supportId,supportTicket}=await import('../../src/staff-support-test-fixture.js');
  const h=supportFixture(),controller=createStaffSupportController(h.options),canary='PRIVATE synthetic exception must not render';
  const failure=()=>{const e=Object.assign(Error(canary),{status:503});Object.defineProperty(e,'message',{get(){assert.fail('The support reducer must not read raw exception messages.')}});return e};
  try{
    h.sdk.list=async()=>{throw failure()};assert.equal(await controller.refresh(),false);assert.equal(controller.state.error,'readError');
    h.sdk.list=async()=>({items:[supportTicket()],nextCursor:'synthetic-next'});await controller.refresh();
    h.sdk.list=async()=>{throw failure()};assert.equal(await controller.more(),false);assert.equal(controller.state.error,'pageError');
    h.sdk.read=async()=>{throw failure()};assert.equal(await controller.open(supportId),false);assert.equal(controller.state.error,'detailError');
    assert.ok(!JSON.stringify(controller.state).includes(canary));
  }finally{controller.dispose()}
  const {createStaffSupportUpdater}=await import('../../src/staff-support-updater.js'),{supportUpdateFixture}=await import('../../src/staff-support-update-test-fixture.js');
  const ufixture=supportUpdateFixture(),updater=createStaffSupportUpdater(ufixture.options);
  try{assert.equal(await updater.start(ufixture.record),true);updater.edit('status','resolved');assert.equal(await updater.prepare(),true);ufixture.updateSdk.readIntent=async()=>{throw failure()};assert.equal(await updater.confirm(),false);assert.equal(updater.state.error,'unconfirmed');assert.ok(!JSON.stringify(updater.state).includes(canary));}finally{updater.dispose()}


});

test('HTTP problem titles and details interpolate only the reviewed retention verbs',()=>{
  const observed={};
  for(const file of runtimeSourceRoots.flatMap(sourceFiles)){
    const messages=callArgumentLists(readFileSync(file,'utf8'),/\bproblem\s*\(/g)
      .flatMap((args)=>args.slice(2).filter((value)=>value?.startsWith('`')&&value.includes('${')));
    if(messages.length)observed[path.relative(workspaceRoot,file)]=messages;
  }
  assert.deepEqual(observed,{
    'server/app.js':['`Only an agency administrator can ${verb} retention settings.`'],
  },'new dynamic HTTP problem titles or details need a reviewed source and synthetic error regression');
});


test('Asset history denial flags and unexpected failures never expose raw exception messages',async()=>{
 const {createStaffClientAssetHistory}=await import('../../src/staff-client-asset-history.js');
 const agencyId='11111111-1111-4111-8111-111111111111',membershipId='71111111-1111-4111-8111-111111111111',clientId='21111111-1111-4111-8111-111111111111',assetId='31111111-1111-4111-8111-111111111111',auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'agency_admin'}};
 const canary='SYNTHETIC-PRIVATE-HISTORY-EXCEPTION';let role='agency_admin';const denied=[],client={readCapabilitiesSnapshot:async()=>({role,capabilities:['clients.read','activity.read'],accessPolicy:{clientScope:'all'}}),readClient:async()=>{const e=Object.assign(Error(canary),{status:503});Object.defineProperty(e,'message',{get(){assert.fail('raw message must not be read')}});throw e;},clientAssets:()=>({})};
 const reader=createStaffClientAssetHistory({client,clientId,entity:'policy',assetId,getContext:()=>auth,onDenied:async(e,parent)=>denied.push({message:e.message,status:e.status,parent})});
 try{assert.equal(await reader.refresh(),false);assert.equal(reader.state.error,'readError');assert.deepEqual(reader.state.items,[]);assert.ok(!JSON.stringify(reader.state).includes(canary));role='assistant';assert.equal(await reader.refresh(),false);assert.equal(reader.state.error,'session');assert.deepEqual(denied,[{message:'Current asset history access could not be verified.',status:401,parent:true}]);}finally{reader.dispose()}
});
