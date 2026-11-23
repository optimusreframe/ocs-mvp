import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearCommunicationDemoMatches,
  getCommunicationDemoMatch,
  setCommunicationDemoMatch,
} from './communication-match-demo-state.js';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

test('communication demo matches persist by agency and channel', () => {
  const storage = memoryStorage();
  assert.equal(setCommunicationDemoMatch(storage, 'agency-a', 'email', 'source-1', 'claim-a'), true);
  assert.equal(setCommunicationDemoMatch(storage, 'agency-a', 'phone', 'source-1', 'claim-phone'), true);
  assert.equal(getCommunicationDemoMatch(storage, 'agency-a', 'email', 'source-1'), 'claim-a');
  assert.equal(getCommunicationDemoMatch(storage, 'agency-a', 'phone', 'source-1'), 'claim-phone');
  assert.equal(getCommunicationDemoMatch(storage, 'agency-b', 'email', 'source-1'), '');
});

test('removing a communication match is scoped and malformed storage fails closed', () => {
  const storage = memoryStorage();
  setCommunicationDemoMatch(storage, 'agency-a', 'email', 'source-1', 'claim-a');
  setCommunicationDemoMatch(storage, 'agency-b', 'email', 'source-1', 'claim-b');
  assert.equal(setCommunicationDemoMatch(storage, 'agency-a', 'email', 'source-1', null), true);
  assert.equal(getCommunicationDemoMatch(storage, 'agency-a', 'email', 'source-1'), '');
  assert.equal(getCommunicationDemoMatch(storage, 'agency-b', 'email', 'source-1'), 'claim-b');
  storage.setItem('ocs.communication-match-demo.v1', '{broken');
  assert.equal(getCommunicationDemoMatch(storage, 'agency-b', 'email', 'source-1'), '');
  assert.equal(clearCommunicationDemoMatches(storage), true);
});

test('storage failures are reported without claiming a demo association was saved', () => {
  const unavailable = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(getCommunicationDemoMatch(unavailable, 'agency-a', 'email', 'source-1'), '');
  assert.equal(setCommunicationDemoMatch(unavailable, 'agency-a', 'email', 'source-1', 'claim-a'), false);
  assert.equal(clearCommunicationDemoMatches(unavailable), false);
});
