import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source=readFileSync(new URL('../db/bootstrap-first-platform-operator.js',import.meta.url),'utf8');

test('first operator bootstrap confirms completion without writing identity or event IDs to stdout',()=>{
  assert.ok(source.includes(String.raw`process.stdout.write('First local platform operator created; audit event recorded.\n');`));
  assert.doesNotMatch(source,/stdout\.write\([^\n]*(?:principalId|eventId)/);
});
