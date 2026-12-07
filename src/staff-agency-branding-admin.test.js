import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const screen = readFileSync(resolve(root, 'src/staff-agency-branding-admin.js'), 'utf8');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');
const staffEntry = readFileSync(resolve(root, 'src/staff-entry.js'), 'utf8');
const authenticatedWorkspace = `${demo}\n${staffAuthGateView}`;

test('branding editor is available only to an authenticated agency Admin', () => {
  const home = authenticatedWorkspace.match(/if\(context.staffClaimsView==='home'\)\{([\s\S]*?)\n    \}else if\(context.staffClaimsView==='custom-fields'\)/)?.[1] || '';
  assert.match(home, /auth\.selectedAgency\.role==='agency_admin'\)button\('Branding y perfil'/);
  assert.match(home, /createStaffAgencyBrandingAdmin\(\{client/);
  assert.match(authenticatedWorkspace, /context.staffClaimsView==='agency-branding'[\s\S]*?staffAgencyBrandingAdmin\.mount\(mount\)/);
  assert.match(staffAuthGateView, /loadSelectedAgencyProfile\(\)/);
});

test('branding form edits every supported profile field and applies the current draft to its preview', () => {
  for (const field of ['legalName', 'contactEmail', 'contactPhone', 'city', 'website', 'licensedStates', 'brandColor']) {
    assert.match(screen, new RegExp(`'${field}'`));
  }
  assert.match(screen, /input\.dataset\.agencyProfileField = field/);
  assert.match(screen, /Elegir color de marca/);
  assert.match(screen, /agencyProfilePreview/);
  assert.match(screen, /Quitar color/);
  assert.match(screen, /Escribe códigos de estado únicos/);
  assert.match(screen, /Usa una URL HTTP o HTTPS pública, sin usuario ni contraseña/);
});

test('branding preview uses a validated Blob stylesheet instead of CSSOM style attributes', () => {
  assert.match(screen, /import \{ applyAgencyBrandingPreview, clearAgencyBrandingPreview \} from '\.\/agency-theme-styles\.js'/);
  assert.match(screen, /applyAgencyBrandingPreview\(state\.values\.brandColor\)/);
  assert.doesNotMatch(screen, /\.style\./);
});

test('branding save uses the authenticated agency profile API and has loading, error, discard and conflict handling', () => {
  assert.match(screen, /readAgencyProfile\(\)/);
  assert.match(screen, /recovery\.send\(state\.profile\.settingsVersion, payload\)/);
  assert.match(screen, /data-agency-profile-save/);
  assert.match(screen, /data-agency-profile-discard/);
  assert.match(screen, /error\?\.status === 412/);
  assert.match(screen, /role', 'alert'/);
  assert.match(screen, /role', 'status'/);
});

test('dedicated Staff exposes the public name, brand color, and logo through the existing recovery client', () => {
  assert.match(staffEntry, /brandingManage=selectedAgency\.role==='agency_admin'&&snapshot\.role==='agency_admin'[\s\S]*?snapshot\.capabilities\.includes\('agency\.access\.manage'\)/);
  assert.match(staffEntry, /dataset\.staffAgencyBrandingOpen/);
  assert.match(staffEntry, /await inspect\(\);[\s\S]*?workspace\.querySelector\('\[data-staff-agency-branding-open\]'\)\?\.focus\(\)/);
  assert.match(staffEntry, /dataset\.staffAgencyBrandingHost/);
  assert.match(staffEntry, /view\.mount\(host\)/);
  assert.match(staffEntry, /editableFields:\['displayName','brandColor'\], includeLogo:true/);
  assert.match(staffEntry, /createStaffAgencyBrandingClient\(\{getClient:\(\)=>baseClient/);
  assert.match(screen, /payloadForFields\(state\.values, fields\)/);
  assert.match(screen, /dataset\.staffAgencyBrandingPanel/);
  assert.match(screen, /fields\.filter\(field => field !== 'brandColor'\)/);
  assert.match(screen, /if \(fields\.includes\('brandColor'\)\)/);
  assert.match(screen, /if\(!includeLogo\|\|typeof client\.readAgencyLogoContext/);
});
