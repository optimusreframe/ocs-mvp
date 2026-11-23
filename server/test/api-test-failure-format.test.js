import test from 'node:test';
import assert from 'node:assert/strict';
import { formatApiTestFailure, formatApiTestSuccess } from './api-test-failure-format.js';

test('API runner failure excerpt retains the assertion and source location from the output tail', () => {
  const output = [
    '✔ prior passing test',
    '✖ AI policy settings failed',
    'ℹ tests 2',
    'ℹ pass 1',
    'ℹ fail 1',
    '✖ failing tests:',
    "✖ AI policy settings failed",
    "  error: 'expected version 3, received 4'",
    '  stack: |- ',
    '    TestContext.<anonymous> (server/test/api.test.js:4759:33)',
  ].join('\n');
  const excerpt = formatApiTestFailure(output);
  assert.match(excerpt, /expected version 3, received 4/);
  assert.match(excerpt, /server\/test\/api\.test\.js:4759:33/);
});

test('API runner failure excerpt redacts database and HTTP URL passwords', () => {
  const excerpt = formatApiTestFailure('postgres://ocs_admin:secret-db@127.0.0.1/db\nhttps://user:secret-token@example.invalid/path');
  assert.match(excerpt, /postgres:\/\/ocs_admin:\[REDACTED\]@127\.0\.0\.1\/db/);
  assert.match(excerpt, /https:\/\/user:\[REDACTED\]@example\.invalid\/path/);
  assert.doesNotMatch(excerpt, /secret-db|secret-token/);
});

test('API runner failure excerpt is bounded by lines and characters', () => {
  const excerpt = formatApiTestFailure(Array.from({ length: 200 }, (_, index) => `line-${index}-${'x'.repeat(80)}`).join('\n'), { maxLines: 5, maxChars: 120 });
  assert.ok(excerpt.length <= 120);
  assert.match(excerpt, /line-199-/);
  assert.doesNotMatch(excerpt, /line-0-/);
});

test('API runner failure formatter rejects invalid inputs without reflecting them', () => {
  assert.equal(formatApiTestFailure(null), '');
  assert.equal(formatApiTestFailure('secret', { maxChars: 0 }), '');
  assert.equal(formatApiTestFailure('secret', { maxLines: Number.MAX_SAFE_INTEGER + 1 }), '');
});

test('API runner compact success retains the prior summary and diagnostics without individual transcript lines', () => {
  const lines = [
    'API test evidence: /synthetic/api-run-example',
    '✔ actual passing test',
    '﹣ opt-in case # SKIP',
    'OpenAPI runtime response coverage: {"registeredOperations":514}',
    'AC14_TIMING_DIAGNOSTIC {"synthetic":true}',
    'AC14_PORTAL_TIMING_DIAGNOSTIC {"synthetic":true}',
    'ℹ tests 2', 'ℹ suites 0', 'ℹ pass 1', 'ℹ fail 0', 'ℹ cancelled 0', 'ℹ skipped 1', 'ℹ todo 0',
  ];
  assert.equal(formatApiTestSuccess(lines.join('\r\n')), [lines[0], ...lines.slice(4, 7), lines[8], lines[9], lines[11]].join('\n') + '\n');
  assert.equal(formatApiTestSuccess(''), '\n');
});

test('API runner verbose success preserves early and late PASS, SKIP and coverage without excerpt limits and redacts URI passwords', () => {
  const transcript = [
    'API test evidence: /synthetic/api-run-example',
    ...Array.from({length: 220}, (_, i) => `✔ case-${i} ${'x'.repeat(80)}`),
    '﹣ opt-in case # SKIP',
    'OpenAPI runtime response coverage: {"registeredOperations":514,"mismatches":0}',
    'postgres://ocs_admin:SYNTHETIC-DB-PASSWORD@127.0.0.1/db',
    'https://user:SYNTHETIC-HTTP-PASSWORD@example.invalid/path',
    'ℹ tests 221', 'ℹ pass 220', 'ℹ fail 0', 'ℹ skipped 1', '',
  ].join('\n');
  const result = formatApiTestSuccess(transcript, {verbose:true});
  assert.equal(result, transcript.replace('SYNTHETIC-DB-PASSWORD','[REDACTED]').replace('SYNTHETIC-HTTP-PASSWORD','[REDACTED]'));
  assert.ok(result.length > 12000);
  assert.match(result, /case-0 /); assert.match(result, /case-219 /); assert.match(result, /opt-in case # SKIP/);
  assert.match(result, /OpenAPI runtime response coverage/);
  assert.doesNotMatch(result, /SYNTHETIC-DB-PASSWORD|SYNTHETIC-HTTP-PASSWORD/);
});

test('API runner success formatter rejects invalid types without reflecting supplied data', () => {
  for (const output of [null, undefined, 1, {}, ['SYNTHETIC-PRIVATE']]) assert.equal(formatApiTestSuccess(output), '');
  for (const verbose of [1, '1', null, {}]) assert.equal(formatApiTestSuccess('SYNTHETIC-PRIVATE', {verbose}), '');
});
