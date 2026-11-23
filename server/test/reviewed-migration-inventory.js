/** Test-only allocation review. No schema mutation or execution authority. */
import assert from 'node:assert/strict';
const reviewedUnusedVersions=Object.freeze([118,457]);
const pinnedHistory=Object.freeze({
  "117_claim_exports.sql": "66fb26c9ee5ea3c18e372781994f459728a719e67865743e6b6acf55dad6c1c9",
  "117_shared_rate_limit_store.sql": "3805c9bc47f20150053bdbead4eebd5aad471c16af64a46335fd996c28cfab2b",
  "119_membership_display_labels.sql": "69fc2ac2905477bd64c0152e0ed91de76dfa2ec50c246487fd99997d90fe17b3",
  "456_automation_rule_write_intents.sql": "2020007fe3f487bc55bc32edcb2ec572da035bf480efb68e898cd8c238ebfc90",
  "458_automation_schedule_current_claim_authority.sql": "733f28a2c8526c82fbd0cc7c76012e15eb6bb8afadd99bf05c36f9d2ec316864",
  "460_native_document_approval_application.sql": "1fe0c29f8df0a5888b608b5e8d33bee5c4362cd020e0d9c9358eea931c9df699"
});
export function nextMigrationPrefix(names){
 assert.ok(Array.isArray(names)&&names.length>0);
 assert.ok(names.every(name=>typeof name==='string'&&/^\d{3}_[a-z0-9_]+\.sql$/.test(name)));
 return Math.max(...names.map(name=>Number(name.slice(0,3))))+1;
}
export function reviewMigrationInventory(entries){
 assert.ok(Array.isArray(entries)&&entries.length>0);
 const names=entries.map(e=>{assert.match(e.name,/^\d{3}_[a-z0-9_]+\.sql$/);assert.match(e.sha256,/^[a-f0-9]{64}$/);return e.name;});
 assert.equal(new Set(names).size,names.length,'Duplicate migration filenames are forbidden');
 assert.deepEqual(names,[...names].sort(),'Migration inventory must retain lexicographic order');
 const versions=names.map(n=>Number(n.slice(0,3))),unique=[...new Set(versions)].sort((a,b)=>a-b),last=unique.at(-1);
 const missing=Array.from({length:last},(_,i)=>i+1).filter(v=>!unique.includes(v));
 assert.deepEqual(missing,reviewedUnusedVersions,'Only the explicitly audited unused versions are permitted; new gaps and retroactive fillers require review');
 const grouped=new Map();for(const name of names){const version=name.slice(0,3);grouped.set(version,[...(grouped.get(version)??[]),name]);}
 assert.deepEqual([...grouped].filter(([,n])=>n.length>1),[
  ['117',['117_claim_exports.sql','117_shared_rate_limit_store.sql']],
  ['147',['147_agency_approval_decide_capability.sql','147_minimize_policy_extraction_cancel_snapshots.sql']],
 ],'Only the applied historical shared prefixes are permitted');
 const observed=new Map(entries.map(e=>[e.name,e.sha256]));
 for(const [name,sha256]of Object.entries(pinnedHistory))assert.equal(observed.get(name),sha256,'Reviewed historical identity/checksum changed: '+name);
 return Object.freeze({files:entries.length,lastVersion:last,nextVersion:nextMigrationPrefix(names),reviewedUnusedVersions});
}
