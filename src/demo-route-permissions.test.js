import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canManageDemoAutomationSettings, canManageDemoIntegrationSettings, canManageDemoWorkflowSettings, DEMO_ROLE_KEYS, DEMO_ROUTE_GROUPS, DEMO_ROUTE_KEYS, demoRouteAccessDecision, demoRouteAccessMessage } from './demo-route-permissions.js';

test('agency administration route is limited to the Admin demo perspective', () => {
  assert.equal(demoRouteAccessDecision('admin', 'Admin'), 'allowed');
  for (const role of ['Adjuster', 'Assistant', 'Accounting', 'Customer', 'Mitigation', 'Superadmin']) {
    assert.equal(demoRouteAccessDecision('admin', role), 'denied', `${role} cannot open agency settings`);
  }
  assert.equal(demoRouteAccessDecision('portal', 'Customer'), 'allowed');
  for (const route of ['dashboard', 'claims', 'documents', 'support', 'ai', 'admin']) {
    assert.equal(demoRouteAccessDecision(route, 'Customer'), 'denied', `Customer cannot open ${route}`);
  }
  assert.equal(demoRouteAccessDecision('mitigation', 'Mitigation'), 'allowed');
  for (const route of ['dashboard', 'claims', 'documents', 'support', 'admin']) {
    assert.equal(demoRouteAccessDecision(route, 'Mitigation'), 'denied', `Mitigation cannot open ${route}`);
  }
  assert.equal(demoRouteAccessDecision('superadmin', 'Superadmin'), 'allowed');
  for (const role of ['Adjuster', 'Assistant', 'Admin', 'Accounting', 'Customer', 'Mitigation']) {
    assert.equal(demoRouteAccessDecision('superadmin', role), 'denied', `${role} cannot open platform administration`);
  }
});

test('Accounting demo perspective is limited to the financial mirror route', () => {
  assert.equal(demoRouteAccessDecision('accounting', 'Accounting'), 'allowed');
  for (const route of ['dashboard', 'claims', 'claim', 'tasks', 'documents', 'templates', 'reports', 'admin', 'support']) {
    assert.equal(demoRouteAccessDecision(route, 'Accounting'), 'denied', `Accounting cannot open ${route}`);
  }
  assert.match(demoRouteAccessMessage('documents', 'Accounting'), /mirror financiero/);
});

test('unknown roles and routes fail closed', () => {
  assert.equal(demoRouteAccessDecision('dashboard', 'Unknown'), 'denied');
  assert.equal(demoRouteAccessDecision('not-a-route', 'Admin'), 'denied');
  assert.equal(demoRouteAccessDecision('', 'Admin'), 'denied');
  assert.equal(demoRouteAccessDecision('dashboard', null), 'denied');
});

test('agency configuration routes are limited to agency Admin', () => {
  for (const route of ['admin', 'readiness', 'import', 'offline', 'backups', 'access']) {
    assert.equal(demoRouteAccessDecision(route, 'Admin'), 'allowed');
    for (const role of ['Adjuster', 'Assistant', 'Accounting', 'Customer', 'Mitigation', 'Superadmin']) {
      assert.equal(demoRouteAccessDecision(route, role), 'denied', `${role} cannot open ${route}`);
    }
  }
  assert.equal(canManageDemoIntegrationSettings('Admin'), true);
  assert.equal(canManageDemoWorkflowSettings('Admin'), true);
  for (const role of ['Adjuster', 'Assistant', 'Accounting', 'Customer', 'Mitigation', 'Superadmin']) {
    assert.equal(canManageDemoIntegrationSettings(role), false, `${role} cannot configure agency integrations`);
    assert.equal(canManageDemoWorkflowSettings(role), false, `${role} cannot configure agency workflows`);
  }
});

test('workflow and automation controls follow their independently delegated capabilities', () => {
  assert.equal(canManageDemoWorkflowSettings('Assistant', ['workflows.manage']), true);
  assert.equal(canManageDemoWorkflowSettings('Assistant', []), false);
  assert.equal(canManageDemoWorkflowSettings('Accounting', ['workflows.manage']), true);
  assert.equal(canManageDemoAutomationSettings('Adjuster', ['automations.manage']), true);
  assert.equal(canManageDemoAutomationSettings('Adjuster', ['workflows.manage']), false);
  assert.equal(canManageDemoAutomationSettings('Assistant', []), false);
  assert.equal(canManageDemoIntegrationSettings('Assistant'), false);
});

test('every known route has an explicit role outcome across the demo roles', () => {
  const routes = DEMO_ROUTE_KEYS;
  const roles = DEMO_ROLE_KEYS;
  const routeClassifications = Object.values(DEMO_ROUTE_GROUPS).flat();
  for (const route of routes) {
    assert.ok(routeClassifications.includes(route), `${route} belongs to at least one access group`);
  }
  for (const route of routeClassifications) assert.ok(routes.includes(route), `${route} is a known route`);

  for (const route of routes) {
    for (const role of roles) {
      const expected = role === 'Customer'
        ? DEMO_ROUTE_GROUPS.customer.includes(route) ? 'allowed' : 'denied'
        : role === 'Mitigation'
          ? DEMO_ROUTE_GROUPS.mitigationPartner.includes(route) ? 'allowed' : 'denied'
          : role === 'Accounting'
            ? DEMO_ROUTE_GROUPS.accounting.includes(route) ? 'allowed' : 'denied'
            : role === 'Superadmin'
              ? DEMO_ROUTE_GROUPS.platformAdmin.includes(route) ? 'allowed' : 'denied'
              : DEMO_ROUTE_GROUPS.agencyAdmin.includes(route)
              ? role === 'Admin' ? 'allowed' : 'denied'
              : DEMO_ROUTE_GROUPS.agencyWorkspace.includes(route)
                ? ['Admin', 'Adjuster', 'Assistant'].includes(role) ? 'allowed' : 'denied'
                : 'denied';
      assert.equal(demoRouteAccessDecision(route, role), expected, `${role} → ${route}`);
    }
  }
});

test('Superadmin demo perspective cannot inherit agency workspace or agency-admin routes', () => {
  assert.equal(demoRouteAccessDecision('superadmin', 'Superadmin'), 'allowed');
  for (const route of [...DEMO_ROUTE_GROUPS.agencyWorkspace, ...DEMO_ROUTE_GROUPS.agencyAdmin]) {
    assert.equal(demoRouteAccessDecision(route, 'Superadmin'), 'denied', `Superadmin requires a separately approved grant for ${route}`);
  }
});

test('denial feedback names the restricted demo area', () => {
  assert.match(demoRouteAccessMessage('admin', 'Adjuster'), /Admin/);
  assert.match(demoRouteAccessMessage('superadmin', 'Admin'), /Superadmin/);
  assert.match(demoRouteAccessMessage('import', 'Assistant'), /Admin/);
  assert.match(demoRouteAccessMessage('claims', 'Customer'), /portal del cliente/);
  assert.match(demoRouteAccessMessage('dashboard', 'Mitigation'), /portal del partner/);
  assert.match(demoRouteAccessMessage('unknown', 'Admin'), /no está disponible/);
});
