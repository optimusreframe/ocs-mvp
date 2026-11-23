import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applyOnboardingLanguage, translateOnboardingValue } from './onboarding-i18n.js';

test('onboarding translation stays compact and supports Spanish and English in both directions', async () => {
  assert.equal(translateOnboardingValue('Crear Agencia de Public Adjuster', 'en-US'), 'Create Public Adjusting Agency');
  assert.equal(translateOnboardingValue('Create Public Adjusting Agency', 'es-MX'), 'Crear Agencia de Public Adjuster');
  assert.equal(translateOnboardingValue('agency@example.invalid', 'en'), 'agency@example.invalid');

  const source = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const screenStart = source.indexOf('<section id="create-agency"');
  const screenEnd = source.indexOf('<div id="demoScreensMount"');
  const initialOnboarding = source.slice(screenStart, screenEnd);
  assert.ok(initialOnboarding.includes('Crear Agencia de Public Adjuster'));
  assert.doesNotMatch(initialOnboarding, /Import Center|Policyholder|Signature packet/);
});

test('onboarding translator updates text nodes, accessible attributes, and document language synchronously', () => {
  const textNodes = [
    { nodeType: 3, nodeValue: ' Crear Agencia de Public Adjuster ' },
    { nodeType: 3, nodeValue: ' Información de la compañía' },
  ];
  let textIndex = 0;
  const attributes = new Map([['placeholder', 'Ej. Coastal Adjusting Demo'], ['aria-label', 'Nombre visible de la agencia *']]);
  const input = {
    getAttribute: (name) => attributes.get(name) || null,
    setAttribute: (name, value) => attributes.set(name, value),
  };
  const documentElement = { lang: 'es' };
  const documentObject = {
    documentElement,
    defaultView: { NodeFilter: { SHOW_TEXT: 4 } },
    createTreeWalker: () => ({ nextNode: () => textNodes[textIndex++] || null }),
  };
  const root = {
    ownerDocument: documentObject,
    dataset: {},
    getAttribute: () => null,
    querySelectorAll: () => [input],
  };

  assert.equal(applyOnboardingLanguage(root, 'en'), 'en');
  assert.equal(textNodes[0].nodeValue, ' Create Public Adjusting Agency ');
  assert.equal(textNodes[1].nodeValue, ' Company information');
  assert.equal(attributes.get('placeholder'), 'e.g. Coastal Adjusting Demo');
  assert.equal(attributes.get('aria-label'), 'Agency display name *');
  assert.equal(root.dataset.uiLanguage, 'en');
  assert.equal(documentElement.lang, 'en');
});

test('bootstrap keeps the full translator out of first-run onboarding', async () => {
  const source = await readFile(new URL('./demo-bootstrap.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ applyOnboardingLanguage \} from '\.\/onboarding-i18n\.js'/);
  assert.doesNotMatch(source, /portal-preview-i18n/);
  assert.match(source, /applyOnboardingLanguage\(document\.getElementById\('create-agency'\), selectedLanguage\)/);
  const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(demo, /async function initialize\(\) \{\s*\(\{ applyPortalPreviewLanguage, loadPortalPreviewTranslations[\s\S]*?\} = await import\('\.\/portal-preview-i18n\.js'\)\);\s*await loadPortalPreviewTranslations\(state\.uiLanguage\)/);
});
