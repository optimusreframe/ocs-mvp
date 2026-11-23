import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const runtimeFiles=[
  'server/app.js',
  'server/index.js',
  'server/production-server.js',
  'server/production-runtime-registry.js',
  'server/production-runtime-static-registry.js',
  'server/production-worker-runtime.js',
];

test('document blob CAS effect remains unregistered from APIs, production composition, and worker entry points',async()=>{
  for(const path of runtimeFiles){
    const source=await readFile(new URL(`../../${path}`,import.meta.url),'utf8');
    assert.equal(source.includes('document-blob-removal-effect'),false,`${path} must not activate the unreviewed blob effect`);
  }
  const manifest=JSON.parse(await readFile(new URL('../../package.json',import.meta.url),'utf8'));
  assert.equal(Object.entries(manifest.scripts).some(([name,command])=>!name.startsWith('test:')&&command.includes('document-blob-removal-effect')),false,
    'no runnable script may activate the effect before its production gate');
});
