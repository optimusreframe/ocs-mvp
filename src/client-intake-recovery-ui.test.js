import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import YAML from 'yaml';

const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8')+'\n'+readFileSync(new URL('./customer-workspace-view.js',import.meta.url),'utf8');
const api=readFileSync(new URL('../server/app.js',import.meta.url),'utf8');
const openapi=readFileSync(new URL('../server/openapi.yaml',import.meta.url),'utf8');

test('client create recovery calls the actor-scoped, status-only endpoint and only opens a current authorized profile',()=>{
  const recovery=source.match(/async function recoverLocalClientCreateAttempt\(\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(recovery,/localCustomerRequest\('\/v1\/clients\/create-attempt'/);
  assert.match(recovery,/headers:\{'idempotency-key':attempt\.key\}/);
  assert.match(recovery,/result\.body\?\.status!=='committed'/);
  assert.match(recovery,/context\.actor===localApiDemoActor\(\)&&context\.role===state\.roleDemo/);
  assert.match(recovery,/clearLocalClientCreateAttempt\(attempt\.key\)/);
  assert.match(recovery,/localCustomerRequest\(`\/v1\/clients\/\$\{encodeURIComponent\(result\.body\.clientId\)\}`/);
});

test('only the opaque key and non-contact scope are kept in session storage before POST',()=>{
  const storage=readFileSync(new URL('./client-intake-attempt-storage.js',import.meta.url),'utf8');
  const submit=source.match(/async function saveLocalClientIntake\(form[\s\S]*?\n\}/)?.[0]||'';
  assert.match(storage,/storage\.setItem\(STORAGE_KEY,JSON\.stringify\(\{key,actor:context\.actor,role:context\.role,agencyId:context\.agencyId\}\)\)/);
  assert.doesNotMatch(storage,/displayName|email|phone|payload/i);
  assert.ok(submit.indexOf('persistLocalClientCreateAttempt(draft.idempotencyKey)')<submit.indexOf("localCustomerRequest('/v1/clients'"));
  assert.match(submit,/clearLocalClientCreateAttempt\(draft\.idempotencyKey\)/);
  assert.match(source,/data-client-create-recovery-acknowledge/);
  assert.match(source,/Esto no demuestra que el perfil no se haya creado/);
});

test('API recovery is actor/agency scoped, no-store, permission checked, and never returns the replay snapshot',()=>{
  const route=api.match(/app\.get\('\/v1\/clients\/create-attempt'[\s\S]*?\n  \}\);/)?.[0]||'';
  assert.match(route,/requirePermission\(request,reply,'clients\.read'\)/);
  assert.match(route,/requirePermission\(request,reply,'clients\.write'\)/);
  assert.match(route,/lockCurrentAgencyCapabilities\(db,request\.actor,\['clients\.read','clients\.write'\]\)/);
  assert.match(route,/WHERE agency_id=\$1 AND actor_id=\$2 AND operation='client\.create'/);
  assert.match(route,/validateReplayClientScope/);
  assert.match(route,/status:'unknown',clientId:null/);
  assert.match(route,/cache-control','private, no-store/);
  assert.doesNotMatch(route,/responseBody\s*[:,}]/);
  const operation=YAML.parse(openapi).paths['/clients/create-attempt'].get;
  assert.ok(operation.parameters.some(p=>p.name==='Idempotency-Key'&&p.in==='header'&&p.required===true));
  const result=operation.responses['200'];
  assert.equal(result.headers['Cache-Control'].schema.const,'private, no-store');
  const schema=result.content['application/json'].schema;
  assert.equal(schema.additionalProperties,false);
  assert.deepEqual(schema.required,['status','clientId']);
  assert.equal(schema.properties.status.type,'string');
  assert.deepEqual(schema.properties.status.enum,['committed','unknown']);
  assert.deepEqual(Object.keys(schema.properties).sort(),['clientId','status']);
});
