import test from 'node:test';
import assert from 'node:assert/strict';
import { addImportReversalHoldBlockers, importReversalRetentionClasses, lockImportReversalRetentionHolds } from '../import-reversal.js';

test('import reversal locks only the retention classes it may delete in deterministic order',async()=>{
  const items=[{clientCreated:true,propertyCreated:true,createdPolicyholderIds:['p1']},{clientCreated:false,propertyCreated:false,createdPolicyholderIds:[]}];
  const classes=importReversalRetentionClasses(items);
  assert.deepEqual(classes,['claim_record','claim_relationship_record','client_record','policyholder_record','property_record']);
  const statements=[];
  const db={async query(sql,values){statements.push({sql,values});if(sql.startsWith('SELECT data_class'))return{rows:[{dataClass:'claim_record'},{dataClass:'property_record'}]};return{rows:[]}}};
  const result=await lockImportReversalRetentionHolds(db,'agency-demo',items);
  assert.deepEqual(result,{classes,activeClasses:['claim_record','property_record']});
  assert.deepEqual(statements.slice(0,classes.length).map(item=>item.values[0]),classes.map(dataClass=>`agency-demo:${dataClass}`));
  assert.deepEqual(statements.at(-1).values,['agency-demo',classes]);
});

test('retention hold blockers are tied to entities the reversal would remove',()=>{
  const check={canReverse:true,cancelledApprovalCount:1001,blockers:[],items:[
    {sourceRecordId:'synthetic-client-created',clientCreated:true,propertyCreated:false,createdPolicyholderIds:[],eligible:true,blockers:[]},
    {sourceRecordId:'synthetic-client-match',clientCreated:false,propertyCreated:false,createdPolicyholderIds:[],eligible:true,blockers:[]},
  ]};
  const guarded=addImportReversalHoldBlockers(check,['client_record']);
  assert.equal(guarded.canReverse,false);
  assert.equal(guarded.items[0].eligible,false);
  assert.match(guarded.items[0].blockers.join(' '),/hold activo de clase completa para client/);
  assert.equal(guarded.items[1].eligible,true,'an existing matched client survives a reversal and is unaffected by a client-record hold');
  assert.equal(guarded.blockers.length,1);
  assert.equal(guarded.cancelledApprovalCount,1001,'retention guard preserves preview metadata without imposing an undeclared low cap');
});
