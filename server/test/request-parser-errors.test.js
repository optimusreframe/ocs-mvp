import test from'node:test';import assert from'node:assert/strict';import{buildApp}from'../app.js';
process.env.OCS_RUNTIME='local-development';
const canary='SYNTHETIC-PARSER-CANARY';let app,queries=0,reached=0;const reports=[],access=[];
test.before(async()=>{
 app=await buildApp({pool:{query(){queries++;throw Error('Unexpected database access')},connect(){queries++;throw Error('Unexpected transaction')}},resolveActor:()=>null,globalRateLimitMax:10000,reportInternalError:e=>reports.push(e),reportAccessEvent:e=>access.push(e)});
 app.post('/v1/auth/parser-probe',async()=>{reached++;return{ok:true}});app.delete('/v1/auth/parser-probe',async()=>{reached++;return{ok:true}});
 app.get('/v1/auth/parser-unknown-error',async()=>{throw Object.assign(Error(canary),{statusCode:400,code:'SYNTHETIC_UNKNOWN_INPUT_ERROR'})});
 app.get('/v1/auth/parser-spoofed-status',async()=>{throw Object.assign(Error(canary),{statusCode:500,code:'FST_ERR_CTP_INVALID_JSON_BODY'})});
 await app.ready();
});test.after(async()=>{await app?.close()});
function safe(response,status,detail){assert.equal(response.statusCode,status,response.body);assert.match(response.headers['content-type'],/^application\/problem\+json/);const body=response.json();assert.equal(body.status,status);if(detail)assert.equal(body.detail,detail);assert.equal(typeof body.traceId,'string');assert.ok(!response.body.includes(canary));assert.ok(!response.body.includes('FST_ERR'));assert.ok(!response.body.includes('SyntaxError'));return body}
for(const[title,method,payload,headers,status,detail]of[
 ['malformed JSON','POST',`{"${canary}":`,{'content-type':'application/json'},400,'The request body is not valid JSON.'],
 ['empty POST JSON','POST',undefined,{'content-type':'application/json'},400,'The request body is not valid JSON.'],
 ['empty DELETE JSON','DELETE',undefined,{'content-type':'application/json'},400,'The request body is not valid JSON.'],
 ['prototype poisoning','POST',`{"__proto__":{"${canary}":true}}`,{'content-type':'application/json'},400,'The request body is not valid JSON.'],
 ['wrong content length','POST','{}',{'content-type':'application/json','content-length':'5'},400,'The request body length is invalid.'],
 ['unsupported media type','POST',canary,{'content-type':'application/x-synthetic-unsupported'},415,'The request content type is not supported.'],
 ['oversized JSON','POST','"'+'x'.repeat(65536)+'"',{'content-type':'application/json'},413,'The request body exceeds the allowed size.']
])test(`request parser ${title} is sanitized and stops before handlers, database and internal-error telemetry`,async()=>{const before=reached,n=reports.length;const response=await app.inject({method,url:'/v1/auth/parser-probe',headers,...(payload===undefined?{}:{payload})});safe(response,status,detail);assert.equal(reached,before);assert.equal(queries,0);assert.equal(reports.length,n);assert.ok(!JSON.stringify(access).includes(canary))});
test('bodyless DELETE and valid JSON retain their existing dispatch, with no parser-generated effect',async()=>{const before=reached;assert.equal((await app.inject({method:'DELETE',url:'/v1/auth/parser-probe'})).statusCode,200);assert.equal((await app.inject({method:'POST',url:'/v1/auth/parser-probe',payload:{synthetic:true}})).statusCode,200);assert.equal(reached,before+2);assert.equal(queries,0)});
test('valid unauthenticated business requests remain denied before the business handler',async()=>{const before=reached;const response=await app.inject({method:'POST',url:'/v1/calendar/events',payload:{title:'Synthetic parser auth test',eventType:'appointment',startsAt:'2026-11-13T12:00:00.654321Z',endsAt:'2026-11-13T13:00:00.654321Z'}});assert.equal(response.statusCode,401);assert.equal(reached,before);assert.equal(queries,0)});
for(const url of ['/v1/auth/parser-unknown-error','/v1/auth/parser-spoofed-status'])test(`unknown runtime errors are not converted to client input errors: ${url}`,async()=>{const n=reports.length;safe(await app.inject({method:'GET',url}),500);assert.equal(reports.length,n+1);assert.equal(reports.at(-1).failureCode,'internal_error');assert.ok(!JSON.stringify(reports).includes(canary))});
