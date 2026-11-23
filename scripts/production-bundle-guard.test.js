import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findProductionMarkerLeaks } from './production-bundle-guard.js';

test('production marker guard scans public HTML as well as bundled JavaScript', () => {
  const leaks = findProductionMarkerLeaks([
    { path: 'index.html', content: '<main>fixture</main>' },
    { path: 'assets/app.js', content: "fetch('/v1/claims')" },
  ]);
  assert.deepEqual(leaks, []);
  assert.deepEqual(findProductionMarkerLeaks([
    { path: 'index.html', content: '<meta name="demo" content="x-ocs-local-portal-demo">' },
  ]), [{ path: 'index.html', marker: 'x-ocs-local-portal-demo' }]);
});

test('production marker guard reports the specific public artifact and marker', () => {
  assert.deepEqual(findProductionMarkerLeaks([
    { path: 'assets/app.js', content: 'prefix 127.0.0.1:4179 suffix' },
  ]), [{ path: 'assets/app.js', marker: '127.0.0.1:4179' }]);
});

test('production marker guard treats actor identifiers as tokens, not substrings in hashed chunk filenames', () => {
  assert.deepEqual(findProductionMarkerLeaks([
    { path: 'assets/app.js', content: 'import("assets/staff-role-capabilities-admin-adCz9CSf.js")' },
  ]), []);
  assert.deepEqual(findProductionMarkerLeaks([
    { path: 'assets/app.js', content: 'actor = "admin-a"' },
  ]), [{ path: 'assets/app.js', marker: 'admin-a' }]);
});

test('production marker guard rejects synthetic client portal credentials', () => {
  assert.deepEqual(findProductionMarkerLeaks([
    { path: 'assets/app.js', content: 'demo login: maria.gonzalez@example.invalid' },
  ]), [{ path: 'assets/app.js', marker: 'maria.gonzalez@example.invalid' }]);
  assert.deepEqual(findProductionMarkerLeaks([
    { path: 'assets/app.js', content: 'step-up: 246810' },
  ]), [{ path: 'assets/app.js', marker: '246810' }]);
});

test('production marker guard rejects local development readiness and roadmap metadata', () => {
  assert.deepEqual(findProductionMarkerLeaks([
    { path: 'index.html', content: '<button>Readiness y operaciones</button>' },
    { path: 'assets/app.js', content: 'local_offline_checker' },
    { path: 'assets/readiness.js', content: 'global_operator_authority' },
    { path: 'assets/app.js', content: "fetch('/__ocs/local-readiness')" },
  ]), [
    { path: 'index.html', marker: 'Readiness y operaciones' },
    { path: 'assets/app.js', marker: 'local_offline_checker' },
    { path: 'assets/readiness.js', marker: 'global_operator_authority' },
    { path: 'assets/app.js', marker: '/__ocs/local-readiness' },
  ]);
});
