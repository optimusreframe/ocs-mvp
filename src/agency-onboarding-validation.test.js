import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { agencyPublicNameValidationMessage } from './agency-onboarding-validation.js';

const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('agency display name is a named field and disables browser autofill suggestions', () => {
  assert.match(html, /<input id="agencyPublic" name="publicName" required maxlength="80" autocomplete="off"/);
});

test('agency display name validation rejects blank and whitespace-only values', () => {
  const message = 'Escribe un nombre visible para la agencia.';
  for (const value of ['', ' ', '\t\n', '   ']) assert.equal(agencyPublicNameValidationMessage(value), message);
  assert.equal(agencyPublicNameValidationMessage('Coastal Adjusting Demo'), '');
});

test('agency onboarding validates the trimmed display name before creating and routing the agency', () => {
  assert.match(source, /agencyPublicNameInput\?\.addEventListener\('input',[\s\S]*?setCustomValidity\(agencyPublicNameValidationMessage\(agencyPublicNameInput\.value\)\)/);
  assert.match(source, /const form = event\.currentTarget;\s*agencyPublicNameInput\?\.setCustomValidity\(agencyPublicNameValidationMessage\(agencyPublicNameInput\.value\)\);\s*if \(!form\.reportValidity\(\)\) return;/);
  assert.match(source, /publicName,\s*color: document\.getElementById\('agencyColor'\)/);
  assert.match(source, /applyAgency\(state\.agency\);\s*document\.body\.classList\.remove\('onboarding-mode'\);\s*window\.go\?\.\('dashboard'\)/);
});
