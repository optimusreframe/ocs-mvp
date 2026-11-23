import assert from 'node:assert/strict';
import test from 'node:test';
import { RETENTION_AGENCY_HOLDABLE_CLASSES, RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS, validateRetentionHold } from '../src/index.js';

test('retention holds require a known data class and a bounded plain reference',()=>{
  assert.deepEqual(validateRetentionHold({dataClass:'claim_export',reference:'Matter-2026-0042'}),{dataClass:'claim_export',reference:'Matter-2026-0042'});
  assert.throws(()=>validateRetentionHold({dataClass:'invented_class',reference:'Matter-1'}),{code:'VALIDATION_ERROR'});
  assert.throws(()=>validateRetentionHold({dataClass:'claim_export',reference:'  '}),{code:'VALIDATION_ERROR'});
  assert.throws(()=>validateRetentionHold({dataClass:'claim_export',reference:`matter\n${'x'.repeat(3)}`}),{code:'VALIDATION_ERROR'});
  assert.throws(()=>validateRetentionHold({dataClass:'claim_export',reference:'x'.repeat(161)}),{code:'VALIDATION_ERROR'});
});

test('agency retention holds exclude data classes explicitly marked as not tenant-scoped',()=>{
  const platformScoped=Object.entries(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS).filter(([,reason])=>reason==='source_not_tenant_scoped').map(([dataClass])=>dataClass);
  assert.ok(platformScoped.length>0);
  for(const dataClass of platformScoped){
    assert.equal(RETENTION_AGENCY_HOLDABLE_CLASSES.includes(dataClass),false,`${dataClass} is not controlled by an agency`);
    assert.throws(()=>validateRetentionHold({dataClass,reference:'Synthetic-Platform-Hold'}),{code:'VALIDATION_ERROR'});
  }
  assert.equal(RETENTION_AGENCY_HOLDABLE_CLASSES.includes('policy_extraction_draft'),true);
  assert.equal(validateRetentionHold({dataClass:'policy_extraction_draft',reference:'Synthetic-Tenant-Hold'}).dataClass,'policy_extraction_draft');
});
