import assert from 'node:assert/strict';
import test from 'node:test';
import { RETENTION_HOLD_ENFORCEMENT_PATHS } from '../packages/ocs-domain/src/retention-policy.js';
import { retentionHoldEnforcementMessage } from './retention-hold-enforcement-view.js';

test('retention hold enforcement view reports known consumers and unknown classes in both languages',()=>{
  assert.match(retentionHoldEnforcementMessage('client_record','es'),/Flujos registrados que consultan este hold: Eliminar cliente · Reversión de importación/);
  assert.match(retentionHoldEnforcementMessage('client_record','en'),/Registered flows that check this hold: Delete client · Import reversal/);
  assert.match(retentionHoldEnforcementMessage('claim_record','es'),/Reversión de importación/);
  assert.match(retentionHoldEnforcementMessage('claim_record','en'),/Import reversal/);
  assert.match(retentionHoldEnforcementMessage('task_record','es'),/Sin flujo de borrado o limpieza registrado/);
  assert.match(retentionHoldEnforcementMessage('task_record','en'),/No deletion or cleanup flow is registered/);
  assert.match(retentionHoldEnforcementMessage('staff_claim_view','es'),/Protección de cambios y borrado de vistas personales de claims/);
  assert.match(retentionHoldEnforcementMessage('staff_claim_view','en'),/Personal claim view change and deletion protection/);
  assert.match(retentionHoldEnforcementMessage('staff_client_view','es'),/Protección de cambios y borrado de vistas personales de clientes/);
  assert.match(retentionHoldEnforcementMessage('staff_client_view','en'),/Personal client view change and deletion protection/);
  assert.match(retentionHoldEnforcementMessage('staff_shared_view','es'),/revocar acceso sigue permitido/);
  assert.match(retentionHoldEnforcementMessage('staff_shared_view','en'),/access revocation remains allowed/);
  assert.equal(Object.keys(RETENTION_HOLD_ENFORCEMENT_PATHS).length,16);
});
