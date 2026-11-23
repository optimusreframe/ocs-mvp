import test from 'node:test';
import assert from 'node:assert/strict';
import { importClientOptionLabel } from './import-client-option-label.js';

test('client matching choices remain distinguishable when display names collide',()=>{
  const clients=[
    {id:'10000000-0000-4000-8000-000000000001',displayName:'Alex Demo'},
    {id:'20000000-0000-4000-8000-000000000002',displayName:'Alex Demo'},
  ];
  const labels=clients.map(importClientOptionLabel);

  assert.notEqual(labels[0],labels[1]);
  assert.match(labels[0],/Alex Demo.*10000000-0000-4000-8000-000000000001/);
  assert.match(labels[1],/Alex Demo.*20000000-0000-4000-8000-000000000002/);
});

test('client matching choice labels never include contact details',()=>{
  const label=importClientOptionLabel({
    id:'30000000-0000-4000-8000-000000000003',
    displayName:'Synthetic Client',
    email:'private@example.invalid',
    phone:'+1-407-555-0100',
  });

  assert.match(label,/Synthetic Client/);
  assert.match(label,/30000000-0000-4000-8000-000000000003/);
  assert.doesNotMatch(label,/private@example\.invalid|407-555-0100/);
});
