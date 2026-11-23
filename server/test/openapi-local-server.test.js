import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parse } from 'yaml';

const openApiPath = fileURLToPath(new URL('../openapi.yaml', import.meta.url));

test('OpenAPI server targets the current loopback API port only', async () => {
  const document = parse(await readFile(openApiPath, 'utf8'));
  assert.deepEqual(document.servers, [{ url: 'http://127.0.0.1:4180/v1', description: 'Local OCS API only' }]);

  const server = new URL(document.servers[0].url);
  assert.equal(server.protocol, 'http:');
  assert.equal(server.hostname, '127.0.0.1');
  assert.equal(server.port, '4180');
  assert.equal(server.pathname, '/v1');
});

test('every OpenAPI capability array matches its runtime catalog and size bound',async()=>{
  const {DEFAULT_ROLE_CAPABILITIES,CONFIGURABLE_ROLE_CAPABILITIES}=await import('../../packages/ocs-domain/src/authorization.js');
  const all=[...new Set(Object.values(DEFAULT_ROLE_CAPABILITIES).flat())].sort(),configurable=[...CONFIGURABLE_ROLE_CAPABILITIES].sort();
  const document=parse(await readFile(openApiPath,'utf8'));let checked=0;
  function visit(value){
    if(!value||typeof value!=='object')return;
    if(Array.isArray(value.items?.enum)&&value.items.enum.includes('tasks.write')){
      const expected=value.items.enum.includes('agency.access.manage')?all:configurable;
      assert.deepEqual([...value.items.enum].sort(),expected);assert.equal(value.maxItems,expected.length);checked++;
    }
    for(const nested of Object.values(value))visit(nested);
  }
  visit(document);assert.ok(checked>0,'capability contracts must remain discoverable');
});

test('OpenAPI aggregate response audit runs after all API behavior tests',async()=>{
  const source=await readFile(new URL('./api.test.js',import.meta.url),'utf8');
  const names=[...source.matchAll(/^test\('([^']+)'/gm)].map(match=>match[1]);
  assert.equal(names.at(-1),'every exercised API response matches its OpenAPI status, media type, and payload contract');
});
