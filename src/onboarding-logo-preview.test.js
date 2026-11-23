import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_ONBOARDING_LOGO_BYTES, mountOnboardingLogoPreview, validateOnboardingLogoFile } from './onboarding-logo-preview.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const appSource = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');

function harness(createReader = () => ({ readAsDataURL(file) { this.result = file.dataUrl; this.onload?.(); } })) {
  const listeners = new Map();
  const input = { files: [], value: '', addEventListener(type, listener) { listeners.set(type, listener); }, removeEventListener(type, listener) { if (listeners.get(type) === listener) listeners.delete(type); } };
  const preview = { children: [], replaceChildren(...children) { this.children = children; } };
  const status = { textContent: '', attributes: {}, setAttribute(key, value) { this.attributes[key] = value; } };
  const document = { createElement(tag) { return { tagName: tag }; } };
  const dispose = mountOnboardingLogoPreview({ input, preview, status, document, createReader });
  return { input, preview, status, listeners, dispose };
}

test('agency logo preview accepts only bounded PNG, JPEG, and WebP files', () => {
  for (const type of ['image/png', 'image/jpeg', 'image/webp']) assert.equal(validateOnboardingLogoFile({ type, size: MAX_ONBOARDING_LOGO_BYTES }), '');
  assert.match(validateOnboardingLogoFile({ type: 'image/svg+xml', size: 100 }), /PNG, JPEG o WebP/);
  assert.match(validateOnboardingLogoFile({ type: 'image/png', size: MAX_ONBOARDING_LOGO_BYTES + 1 }), /256 KiB/);
  assert.match(validateOnboardingLogoFile({ type: 'image/png', size: 0 }), /vacío/);
});

test('agency onboarding wires the bounded local preview and announces its status accessibly', () => {
  assert.match(html, /id="agencyLogo" type="file" accept="image\/png,image\/jpeg,image\/webp"/);
  assert.match(html, /id="agencyLogoStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(appSource, /await import\('\.\/onboarding-logo-preview\.js'\)/);
  assert.match(appSource, /logoInput\?\.addEventListener\('change', async \(\) =>/);
  assert.match(appSource, /mountOnboardingLogoPreview\(\{\s*input: logoInput,\s*preview: document\.getElementById\('agencyLogoPreview'\),\s*status,\s*\}\)/);
  assert.doesNotMatch(appSource, /import \{ mountOnboardingLogoPreview \} from '\.\/onboarding-logo-preview\.js'/);
  assert.match(appSource, /await import\('\.\/policy-intake-demo\.js'\)/);
  assert.doesNotMatch(appSource, /from '\.\/policy-intake-demo\.js'/);
  assert.doesNotMatch(html, /agencyLogo\.addEventListener\('change'.*FileReader/);
});

test('agency logo preview reads a valid image locally and makes no persistence or network calls', () => {
  const dataUrl = `data:image/png;base64,${'A'.repeat(16)}`;
  const ui = harness();
  ui.input.files = [{ type: 'image/png', size: 12, dataUrl }];
  ui.listeners.get('change')();
  assert.deepEqual(ui.preview.children[0], { tagName: 'img', alt: 'Vista previa local del logo', src: dataUrl });
  assert.match(ui.status.textContent, /no se guarda ni se envía/);
  assert.equal(ui.input.value, '');
});

test('agency logo preview rejects unsupported files before constructing a reader', () => {
  let reads = 0;
  const ui = harness(() => { reads += 1; throw new Error('should not be called'); });
  ui.input.files = [{ type: 'image/svg+xml', size: 12 }];
  ui.listeners.get('change')();
  assert.equal(reads, 0);
  assert.match(ui.status.textContent, /PNG, JPEG o WebP/);
  assert.equal(ui.input.value, '');
});

test('agency logo preview rejects malformed data URLs and reports reader failures', () => {
  const ui = harness(() => ({ readAsDataURL() { this.result = 'data:text/html;base64,PHNjcmlwdD4='; this.onload?.(); } }));
  ui.input.files = [{ type: 'image/png', size: 12 }];
  ui.listeners.get('change')();
  assert.equal(ui.preview.children.length, 0);
  assert.match(ui.status.textContent, /no se pudo validar/i);

  const errorUi = harness(() => ({ readAsDataURL() { this.onerror?.(); } }));
  errorUi.input.files = [{ type: 'image/png', size: 12 }];
  errorUi.listeners.get('change')();
  assert.match(errorUi.status.textContent, /no se pudo leer/i);
});

test('agency logo preview ignores stale reads and removes its listener on cleanup', () => {
  const readers = [];
  const ui = harness(() => { const reader = {}; reader.readAsDataURL = () => readers.push(reader); return reader; });
  ui.input.files = [{ type: 'image/png', size: 12 }]; ui.listeners.get('change')();
  ui.input.files = [{ type: 'image/jpeg', size: 12 }]; ui.listeners.get('change')();
  readers[0].result = `data:image/png;base64,${'A'.repeat(16)}`; readers[0].onload();
  assert.equal(ui.preview.children.length, 0);
  readers[1].result = `data:image/jpeg;base64,${'B'.repeat(16)}`; readers[1].onload();
  assert.equal(ui.preview.children[0].src, readers[1].result);
  ui.dispose();
  assert.equal(ui.listeners.has('change'), false);
});
