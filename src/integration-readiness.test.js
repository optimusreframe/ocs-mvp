import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { INTEGRATION_READINESS, integrationReadinessStateLabel } from './integration-readiness.js';
import { loadPortalPreviewTranslations, translatePortalPreviewText } from './portal-preview-i18n.js';

await Promise.all([loadPortalPreviewTranslations('es'), loadPortalPreviewTranslations('en')]);
const demoSource = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');

test('provider readiness inventory covers approved research topics without enabling connections', () => {
  assert.deepEqual(INTEGRATION_READINESS.map(item => item.id), ['gmail', 'vonage', 'whatsapp', 'claude']);
  assert.ok(INTEGRATION_READINESS.every(item => item.state === 'proposal' || item.state === 'unverified'));
  assert.equal(integrationReadinessStateLabel('proposal'), 'Proposal · no account connected');
  assert.equal(integrationReadinessStateLabel('unverified'), 'Primary-source verification pending');
  const gmail = INTEGRATION_READINESS.find(item => item.id === 'gmail');
  assert.match(gmail.capabilities.join(' '), /gmail\.readonly/);
  assert.match(gmail.capabilities.join(' '), /1,200,000 units\/minute\/project/);
  assert.match(gmail.capabilities.join(' '), /has not published a final overage price/);
  assert.match(gmail.capabilities.join(' '), /history\.list returns 404/);
  assert.match(gmail.capabilities.join(' '), /gmail\.send/);
  const vonage = INTEGRATION_READINESS.find(item => item.id === 'vonage');
  assert.match(vonage.capabilities.join(' '), /13 months/);
  assert.match(vonage.capabilities.join(' '), /depend on country, route, product and account contract/);
  assert.match(vonage.capabilities.join(' '), /Since May 1, 2026/);
  assert.match(vonage.capabilities.join(' '), /incremental monthly tiers based on CDRs returned/);
  assert.match(vonage.capabilities.join(' '), /account-specific rates require an authorized dashboard export/);
  assert.match(vonage.capabilities.join(' '), /not a quote/);
  assert.ok(vonage.links.some(link => link.href === 'https://api.support.vonage.com/hc/en-us/articles/14120591937692-How-does-the-Reports-API-pricing-work'));
  assert.ok(vonage.links.some(link => link.href === 'https://developer.vonage.com/en/dashboard/control/pricing'));
  const whatsapp = INTEGRATION_READINESS.find(item => item.id === 'whatsapp');
  assert.match(whatsapp.capabilities.join(' '), /explicit opt-in/);
  assert.match(whatsapp.capabilities.join(' '), /official collections confirm the WhatsApp Cloud API/);
  assert.match(whatsapp.capabilities.join(' '), /do not verify the requested agent workflow in existing assistant groups/);
  assert.match(whatsapp.capabilities.join(' '), /participant limits.*remain unverified/);
  assert.doesNotMatch(whatsapp.capabilities.join(' '), /up to 8 participants/);
  assert.match(whatsapp.capabilities.join(' '), /is enabled in OCS/);
  assert.ok(whatsapp.links.some(link => link.href === 'https://www.postman.com/meta/whatsapp-business-platform/overview'));
  assert.match(INTEGRATION_READINESS.find(item => item.id === 'claude').capabilities.join(' '), /does not call a model/);
});

test('provider research links point to official provider sources over HTTPS', () => {
  const officialHosts = new Set(['developers.google.com', 'developer.vonage.com', 'api.support.vonage.com', 'www.vonage.com', 'business.whatsapp.com', 'whatsappbusiness.com', 'developers.facebook.com', 'platform.claude.com', 'www.postman.com']);
  for (const provider of INTEGRATION_READINESS) {
    assert.ok(provider.links.length > 0, `${provider.id} should cite first-party documentation`);
    for (const link of provider.links) {
      const url = new URL(link.href);
      assert.equal(url.protocol, 'https:');
      assert.ok(officialHosts.has(url.hostname), `${link.href} must use an official provider domain`);
      if (url.hostname === 'www.postman.com') assert.match(url.pathname, /^\/meta\/whatsapp-business-platform\//, 'Postman collection must belong to Meta’s official workspace');
      assert.ok(link.label.length > 0);
    }
  }
});

test('readiness inventory is deeply immutable and unknown states stay explicit', () => {
  assert.ok(Object.isFrozen(INTEGRATION_READINESS));
  for (const provider of INTEGRATION_READINESS) {
    assert.ok(Object.isFrozen(provider));
    assert.ok(Object.isFrozen(provider.capabilities));
    assert.ok(Object.isFrozen(provider.links));
    assert.ok(provider.links.every(Object.isFrozen));
  }
  assert.equal(integrationReadinessStateLabel('connected'), 'Status not configured · verify before use');
  assert.equal(integrationReadinessStateLabel(undefined), 'Status not configured · verify before use');
});

test('all integration readiness details and source labels have reversible Spanish and English copy', () => {
  const englishCopy = [
    'Provider requirements · Gate 2',
    'Research snapshot · 9 Nov 2026. No accounts connected. Prices and quotas change by provider, region, account and contract; this is not a tenant quote. Confirm scope, legal review and approval before implementation.',
    ...INTEGRATION_READINESS.flatMap(provider => [provider.title, integrationReadinessStateLabel(provider.state), ...provider.capabilities, ...provider.links.map(link => link.label)]),
  ];
  for (const english of englishCopy) {
    const spanish = translatePortalPreviewText(english, 'es');
    assert.notEqual(spanish, english, `Spanish translation missing for: ${english}`);
    assert.equal(translatePortalPreviewText(spanish, 'en'), english, `Translation pair should reverse: ${english}`);
  }
  assert.equal(translatePortalPreviewText('Requisitos de proveedores · Gate 2', 'en'), 'Provider requirements · Gate 2');
  assert.equal(translatePortalPreviewText('Consulta pública · 9 nov 2026. No hay cuentas conectadas. Los precios y cuotas cambian según proveedor, región, cuenta y contrato; esto no es una cotización del tenant. Confirma alcance, revisión legal y aprobación antes de implementar.', 'en'), englishCopy[1]);
});

test('provider research module loads only after entering Integrations and has visible retry states', () => {
  assert.doesNotMatch(demoSource, /import\s*\{\s*INTEGRATION_READINESS\s*,\s*integrationReadinessStateLabel\s*\}\s*from/);
  assert.match(demoSource, /import\('\.\/integration-readiness\.js'\)/);
  const routeGuard = demoSource.indexOf("if(document.querySelector('.screen.active')?.id!=='integrations')return;");
  const featureRender = demoSource.indexOf('renderIntegrationReadiness(screen,grid);');
  assert.ok(routeGuard >= 0 && featureRender > routeGuard, 'navigation must confirm Integrations is active before rendering/loading the feature');
  assert.match(demoSource, /data-integration-readiness-loading/);
  assert.match(demoSource, /Cargando guía local de requisitos de proveedores/);
  assert.match(demoSource, /No se pudo cargar la guía de requisitos de proveedores[\s\S]*?Reintentar carga/);
  assert.match(demoSource, /screen\.isConnected&&document\.querySelector\('\.screen\.active'\)\?\.id==='integrations'/);
});
