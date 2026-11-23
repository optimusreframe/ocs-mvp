import assert from 'node:assert/strict';
import test from 'node:test';
import { toDateTimeLocalValue, taskDueDateFields } from './datetime-local-value.js';

test('datetime-local formatting preserves the selected local wall time across UTC storage', () => {
  assert.equal(toDateTimeLocalValue('2026-10-27T13:00:00.000Z', 240), '2026-10-27T09:00');
  assert.equal(toDateTimeLocalValue('2026-10-27T13:00:00.000Z', -120), '2026-10-27T15:00');
  assert.equal(toDateTimeLocalValue('2026-01-01T02:30:00.000Z', 300), '2025-12-31T21:30');
});

test('datetime-local formatting fails closed for missing, invalid, or unsafe offsets', () => {
  assert.equal(toDateTimeLocalValue(''), '');
  assert.equal(toDateTimeLocalValue('not a date', 0), '');
  assert.equal(toDateTimeLocalValue('2026-10-27T13:00:00.000Z', 1441), '');
});

test('Task edit omission preserves a deadline whose display cannot represent its seconds and microseconds',()=>{
 const displayed=toDateTimeLocalValue('2026-12-01T10:15:27.123456Z',0);assert.equal(displayed,'2026-12-01T10:15');assert.deepEqual(taskDueDateFields({editing:true,value:displayed,originalValue:displayed}),{});assert.deepEqual(taskDueDateFields({editing:true,value:'',originalValue:''}),{});
});
test('explicit Task deadline changes and removal stay intentional and invalid input fails closed',()=>{
 assert.deepEqual(taskDueDateFields({editing:true,value:'',originalValue:'2026-12-01T10:15'}),{dueAt:null});assert.deepEqual(taskDueDateFields({editing:true,value:'2026-12-02T10:15:00Z',originalValue:'2026-12-01T10:15'}),{dueAt:'2026-12-02T10:15:00.000Z'});assert.deepEqual(taskDueDateFields({editing:false,value:''}),{dueAt:null});assert.throws(()=>taskDueDateFields({value:'invalid'}),TypeError);
});
