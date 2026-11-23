import test from 'node:test';
import assert from 'node:assert/strict';
import { canSchedulePortalAppointment, portalRequestRefreshState } from './portal-request-state.js';

test('portal refresh preserves a just-saved success message while reloading the list', () => {
  const current = { loading: false, error: 'stale error', message: 'Solicitud guardada localmente.', items: [{ id: 'demo-1' }] };
  assert.deepEqual(portalRequestRefreshState(current, { preserveMessage: true }), {
    loading: true,
    error: '',
    message: 'Solicitud guardada localmente.',
    items: [{ id: 'demo-1' }],
  });
});

test('manual portal refresh clears stale status messages', () => {
  const current = { loading: false, error: '', message: 'Solicitud guardada localmente.', items: [] };
  assert.equal(portalRequestRefreshState(current).message, '');
});

test('internal calendar scheduling is offered only for an in-review appointment with calendar write permission', () => {
  const appointment = { category: 'appointment', status: 'in_review' };
  assert.equal(canSchedulePortalAppointment(appointment, { calendarWrite: true }), true);
  assert.equal(canSchedulePortalAppointment(appointment, { calendarWrite: false }), false);
  assert.equal(canSchedulePortalAppointment({ ...appointment, status: 'new' }, { calendarWrite: true }), false);
  assert.equal(canSchedulePortalAppointment({ ...appointment, status: 'answered' }, { calendarWrite: true }), false);
  assert.equal(canSchedulePortalAppointment({ ...appointment, status: 'closed' }, { calendarWrite: true }), false);
  assert.equal(canSchedulePortalAppointment({ ...appointment, category: 'general' }, { calendarWrite: true }), false);
  assert.equal(canSchedulePortalAppointment(null, { calendarWrite: true }), false);
});
