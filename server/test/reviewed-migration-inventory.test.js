import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {reviewMigrationInventory,nextMigrationPrefix} from './reviewed-migration-inventory.js';
const directory=new URL('../db/migrations/',import.meta.url);
const entries=await Promise.all((await readdir(directory)).filter(n=>n.endsWith('.sql')).sort().map(async name=>({name,sha256:createHash('sha256').update(await readFile(new URL(name,directory))).digest('hex')})));
const add=name=>[...entries,{name,sha256:'a'.repeat(64)}].sort((a,b)=>a.name.localeCompare(b.name));
const latest=Math.max(...entries.map(e=>Number(e.name.slice(0,3)))),future=latest+1;
const filename=version=>String(version).padStart(3,'0')+'_synthetic_future.sql';
test('Audited current inventory exposes actual count and next numeric version without granting execution',()=>{
 const out=reviewMigrationInventory(entries);assert.deepEqual(out,{files:entries.length,lastVersion:latest,nextVersion:future,reviewedUnusedVersions:[118,457]});assert.ok(Object.isFrozen(out)&&Object.isFrozen(out.reviewedUnusedVersions));
});
test('A future allocated numeric version is permitted without changing historical identities',()=>{
 const out=reviewMigrationInventory(add(filename(future)));assert.equal(out.files,entries.length+1);assert.equal(out.nextVersion,future+1);
});
test('A new omitted version is rejected instead of expanding the reviewed exception list',()=>{
 assert.throws(()=>reviewMigrationInventory(entries.filter(e=>!e.name.startsWith('459_'))));
 assert.throws(()=>reviewMigrationInventory(add(filename(future+1))));
});
test('Retroactive filler for a reviewed unallocated version requires a new review',()=>{
 for(const version of ['118','457'])assert.throws(()=>reviewMigrationInventory(add(version+'_synthetic_retrofill.sql')));
});
test('New shared prefixes and duplicate filenames remain rejected',()=>{
 assert.throws(()=>reviewMigrationInventory(add('458_synthetic_duplicate.sql')));
 assert.throws(()=>reviewMigrationInventory([...entries,entries[0]]));
});
test('A changed or renamed pinned neighbor and missing watermark cannot be accepted as the reviewed history',()=>{
 for(const prefix of ['456_','458_','460_']){
  assert.throws(()=>reviewMigrationInventory(entries.map(e=>e.name.startsWith(prefix)?{...e,sha256:'0'.repeat(64)}:e)));
  assert.throws(()=>reviewMigrationInventory(entries.map(e=>e.name.startsWith(prefix)?{...e,name:prefix+'synthetic_rename.sql'}:e)));
 }
 assert.throws(()=>reviewMigrationInventory(entries.filter(e=>!e.name.startsWith('460_'))));
});
test('Numeric allocation follows the highest prefix rather than file cardinality',()=>{
 assert.equal(nextMigrationPrefix(['001_a.sql','002_a.sql','002_b.sql']),3);
 assert.throws(()=>nextMigrationPrefix([]));assert.throws(()=>nextMigrationPrefix(['invalid.sql']));
});
