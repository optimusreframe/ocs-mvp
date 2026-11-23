import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIGURABLE_ROLE_CAPABILITIES } from '../packages/ocs-domain/src/authorization.js';
import { localCapabilityLabels } from './role-capability-labels.js';

test('Admin role editor has one visible label for every server-delegable capability', () => {
  assert.deepEqual(localCapabilityLabels.map(([capability]) => capability), CONFIGURABLE_ROLE_CAPABILITIES);
  assert.ok(Object.isFrozen(localCapabilityLabels));
  for (const entry of localCapabilityLabels) {
    const [capability, label] = entry;
    assert.ok(Object.isFrozen(entry));
    assert.equal(typeof label, 'string');
    assert.ok(label.trim().length > 0, `${capability} has a non-empty label`);
  }
  assert.equal(localCapabilityLabels.find(([capability]) => capability === 'documents.publish')?.[1], 'Publicar documentos en el portal');
});
