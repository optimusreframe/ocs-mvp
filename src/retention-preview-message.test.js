import test from 'node:test';
import assert from 'node:assert/strict';
import { retentionPreviewReasonMessage, retentionPreviewStatusMessage } from './retention-preview-message.js';

test('retention previews distinguish platform scope, unsafe lifecycle, and manual lineage review',()=>{
  assert.match(retentionPreviewReasonMessage('source_not_tenant_scoped'),/plataforma/);
  assert.match(retentionPreviewReasonMessage('no_safe_terminal_state'),/estado final seguro/);
  assert.match(retentionPreviewReasonMessage('operational_ttl_managed'),/TTL operativo separado/);
  assert.match(retentionPreviewReasonMessage('lineage_requires_manual_review'),/relaciones necesarias para recuperación/);
  assert.match(retentionPreviewReasonMessage('unknown'),/fuente segura/);
});

test('retention previews never present null or invalid counts as candidates',()=>{
  assert.equal(retentionPreviewStatusMessage({reason:'period_not_configured'}),'Vista previa no disponible · configura plazo y base legal.');
  assert.equal(retentionPreviewStatusMessage({reason:'lineage_requires_manual_review'}),retentionPreviewReasonMessage('lineage_requires_manual_review'));
  assert.equal(retentionPreviewStatusMessage({reason:'aged_records_counted',agedRecordCount:null},{apiMode:true}),'Conteo no disponible; no se aplicará borrado.');
  assert.equal(retentionPreviewStatusMessage({reason:'aged_records_counted',agedRecordCount:-1},{apiMode:true}),'Conteo no disponible; no se aplicará borrado.');
  assert.equal(retentionPreviewStatusMessage({reason:'aged_records_counted',agedRecordCount:3,legalHoldsEvaluated:false},{apiMode:true}),'3 registros por antigüedad · legal hold no evaluado · sin borrado.');
  assert.equal(retentionPreviewStatusMessage({reason:'aged_records_counted',agedRecordCount:3,legalHoldsEvaluated:false}), 'Vista previa de demo · 3 registros ficticios por antigüedad · legal hold no evaluado · sin borrado.');
  assert.equal(retentionPreviewStatusMessage({reason:'aged_records_counted',agedRecordCount:3,legalHoldsEvaluated:true,activeHoldCount:0,heldAgedRecordCount:0}),'3 registros por antigüedad · holds evaluados, ninguno activo · sin borrado.');
  assert.equal(retentionPreviewStatusMessage({reason:'aged_records_counted',agedRecordCount:3,legalHoldsEvaluated:true,activeHoldCount:1,heldAgedRecordCount:3}),'3 registros por antigüedad · 1 hold(s) de clase completa · 3 protegidos · sin borrado.');
  assert.equal(retentionPreviewStatusMessage({reason:'aged_records_counted',agedRecordCount:3,legalHoldsEvaluated:true,activeHoldCount:1,heldAgedRecordCount:4}),'Evaluación de holds incompleta; no se aplicará borrado.');
});
