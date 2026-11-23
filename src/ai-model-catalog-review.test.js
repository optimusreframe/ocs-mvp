import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { aiModelCatalogReviewRows } from './ai-model-catalog-review.js';

test('agency AI settings can present versioned model cost proposals without enabling a provider', async () => {
  const rows = aiModelCatalogReviewRows();
  assert.deepEqual(rows.map(({ model, enabled, status, maxRequestReservation }) => ({ model, enabled, status, maxRequestReservation })), [
    { model: 'claude-haiku-5-5', enabled: false, status: 'proposed', maxRequestReservation: '$0.022048' },
    { model: 'claude-sonnet-5-5', enabled: false, status: 'proposed', maxRequestReservation: '$0.440960' },
  ]);
  assert.ok(rows.every((row) => row.sourceCheckedAt === '2026-11-04' && row.maxInputTokens === 100_000 && row.maxOutputTokens === 4_096));
});

test('the candidate review exposes versioned Admin decisions and remains mounted inside AI policy settings', async () => {
  const [view, demo] = await Promise.all([
    readFile(new URL('./ai-model-catalog-review.js', import.meta.url), 'utf8'),
    readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),
  ]);
  assert.match(view, /Aprobado para configuración/);
  assert.match(view, /dataset\.aiModelAction/);
  assert.match(view, /Aprobar configuración/);
  assert.match(view, /Rechazar propuesta/);
  assert.match(view, /onDecision\(\{ action, provider: row\.provider, model: row\.model \}\)/);
  assert.match(view, /ejecución permanece desactivada/);
  assert.match(demo, /import\('\.\/ai-model-catalog-review\.js'\)\.then\(\(\{renderAiModelCatalogReview\}\)/);
  assert.match(demo, /catalogReview\.replaceWith\(renderAiModelCatalogReview\(document,\{/);
  assert.match(demo, /decideLocalAiModelProposal/);
});
