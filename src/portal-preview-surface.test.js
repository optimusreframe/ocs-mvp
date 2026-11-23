import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setAuthenticatedCustomerPortalSurface } from './portal-preview-surface.js';

const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

function portalFixture() {
  const surfaces = [{ hidden: false }, { hidden: false }, { hidden: false }, { hidden: false }];
  const adminControl = { hidden: false };
  return {
    surfaces,
    adminControl,
    querySelectorAll(selector) {
      assert.equal(selector, '.screenhead, .clientframe, .mobilepreview, .full-demo-records');
      return surfaces;
    },
    querySelector(selector) {
      assert.equal(selector, '#portalVisibilityConfig');
      return adminControl;
    },
  };
}

test('Customer Portal hides static claim-shaped previews before and after API authentication', () => {
  const portal = portalFixture();
  assert.equal(setAuthenticatedCustomerPortalSurface(portal, { authenticated: true, role: 'Customer', apiEnabled: true }), true);
  assert.deepEqual(portal.surfaces.map((surface) => surface.hidden), [true, true, true, true]);
  assert.equal(portal.adminControl.hidden, true);
  const unauthenticated = portalFixture();
  assert.equal(setAuthenticatedCustomerPortalSurface(unauthenticated, { authenticated: false, role: 'Customer', apiEnabled: true }), false);
  assert.deepEqual(unauthenticated.surfaces.map((surface) => surface.hidden), [true, true, true, true]);
  assert.equal(unauthenticated.adminControl.hidden, true);
});

test('staff role or unavailable local API restores the ordinary preview surface', () => {
  for (const context of [
    { authenticated: true, role: 'Adjuster', apiEnabled: true },
    { authenticated: true, role: 'Customer', apiEnabled: false },
  ]) {
    const portal = portalFixture();
    assert.equal(setAuthenticatedCustomerPortalSurface(portal, context), false);
    assert.deepEqual(portal.surfaces.map((surface) => surface.hidden), [false, false, false, false]);
    assert.equal(portal.adminControl.hidden, false);
  }
});

test('the authenticated Portal renderer applies the surface boundary before rendering API data', () => {
  const renderer = demo.match(/function renderLocalDemoPortalRequests\(\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(renderer, /setAuthenticatedCustomerPortalSurface\(portal,\{authenticated:portalDemoAuthenticated,role:state\.roleDemo,apiEnabled:import\.meta\.env\.DEV===true\}\)/);
  assert.ok(renderer.indexOf('setAuthenticatedCustomerPortalSurface') < renderer.indexOf("if(state.roleDemo!=='Customer'"));
  const mainRender = demo.match(/function render\(\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(mainRender, /if\(import\.meta\.env\.DEV\)\{[\s\S]*?renderLocalDemoPortalRequests\(\)/, 'role and session changes reapply the Portal surface boundary');
});
