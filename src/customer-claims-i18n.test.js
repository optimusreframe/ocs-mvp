import assert from 'node:assert/strict';
import test from 'node:test';
import { translateCustomerClaimsText } from './customer-claims-i18n.js';

test('Customer 360 claim filter copy follows Spanish and English interface locales', () => {
  assert.equal(translateCustomerClaimsText('Buscar claims', 'es-US'), 'Buscar claims');
  assert.equal(translateCustomerClaimsText('Buscar claims', 'en-US'), 'Search claims');
  assert.equal(translateCustomerClaimsText('Fecha de pérdida · reciente', 'en'), 'Loss date · newest');
  assert.equal(translateCustomerClaimsText('Número, cliente, etapa o región', 'en'), 'Number, client, stage, or region');
  assert.equal(translateCustomerClaimsText('Texto escrito por una persona', 'en'), 'Texto escrito por una persona');
});
