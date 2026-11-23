import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortalAppointmentRecord, DEMO_PORTAL_APPOINTMENT_ID, isValidPortalRescheduleDateInput, latestPortalAppointmentEvent } from './portal-appointment.js';

test('confirm appointment creates a local record scoped to the active claim', () => {
  const record = createPortalAppointmentRecord({ id: 'PORTAL-1', claimId: 'OCS-DEMO-1', action: 'confirm', createdAt: '2026-10-23T12:00:00Z' });
  assert.equal(record.appointmentId, DEMO_PORTAL_APPOINTMENT_ID);
  assert.equal(record.relatedClaim, 'OCS-DEMO-1');
  assert.equal(record.origin, 'customer_portal');
  assert.equal(record.status, 'Confirmada · demo');
});

test('reschedule requests require a time and reason and remain pending local review', () => {
  assert.throws(() => createPortalAppointmentRecord({ id: 'PORTAL-2', claimId: 'OCS-DEMO-1', action: 'reschedule', createdAt: '2026-10-23T12:00:00Z', requestedAt: '2026-10-25T14:00', reason: '   ' }));
  const record = createPortalAppointmentRecord({ id: 'PORTAL-2', claimId: 'OCS-DEMO-1', action: 'reschedule', createdAt: '2026-10-23T12:00:00Z', requestedAt: '2026-10-25T14:00', reason: 'No puedo estar en casa a esa hora' });
  assert.equal(record.type, 'Cambio de cita');
  assert.equal(record.status, 'Pendiente de revisión · demo');
  assert.equal(record.requestedAt, '2026-10-25T14:00');
  assert.equal(record.reason, 'No puedo estar en casa a esa hora');
  assert.equal(record.origin, 'customer_portal');
});

test('Portal date input validation checks format, future time, and minimum in agency-local form', () => {
  const now = Date.parse('2026-10-23T12:00:00-04:00');
  assert.equal(isValidPortalRescheduleDateInput('2026-10-24T12:00', { minimum: '2026-10-24T00:00', now }), true);
  assert.equal(isValidPortalRescheduleDateInput('', { now }), false);
  assert.equal(isValidPortalRescheduleDateInput('2026-02-30T12:00', { now }), false);
  assert.equal(isValidPortalRescheduleDateInput('2026-10-24T12:00', { minimum: '2026-10-25T00:00', now }), false);
  assert.equal(isValidPortalRescheduleDateInput('2026-10-23T11:59', { now }), false);
});

test('reschedule validation rejects impossible, malformed, past, and oversized requests', () => {
  const base = { id: 'PORTAL-3', claimId: 'OCS-DEMO-1', action: 'reschedule', createdAt: '2026-10-23T12:00:00Z', reason: 'Solicito otro horario' };
  for (const requestedAt of ['2026-02-30T14:00', '2026-10-25 14:00', '2026-10-25T25:00', '2026-10-22T11:00']) {
    assert.throws(() => createPortalAppointmentRecord({ ...base, requestedAt }), /fecha y hora futuras válidas/);
  }
  assert.throws(() => createPortalAppointmentRecord({ ...base, createdAt: 'fecha inválida', requestedAt: '2026-10-25T14:00' }), /fecha de registro válidos/);
  assert.throws(() => createPortalAppointmentRecord({ ...base, requestedAt: '2026-10-25T14:00', reason: 'x'.repeat(301) }), /300 caracteres/);
});

test('portal appointment state uses the newest event for exactly the current claim', () => {
  const events = [
    { id: 'older-pending', appointmentId: DEMO_PORTAL_APPOINTMENT_ID, relatedClaim: 'OCS-DEMO-1', status: 'Pendiente de revisión · demo', createdAt: '2026-10-25T12:00:00Z' },
    { id: 'other-claim', appointmentId: DEMO_PORTAL_APPOINTMENT_ID, relatedClaim: 'OCS-DEMO-2', status: 'Confirmada · demo', createdAt: '2026-10-27T12:00:00Z' },
    { id: 'newer-confirmed', appointmentId: DEMO_PORTAL_APPOINTMENT_ID, relatedClaim: 'OCS-DEMO-1', status: 'Confirmada · demo', createdAt: '2026-10-26T12:00:00Z' },
  ];
  const originalOrder = events.map((event) => event.id);
  assert.equal(latestPortalAppointmentEvent(events, 'OCS-DEMO-1')?.id, 'newer-confirmed');
  assert.equal(latestPortalAppointmentEvent(events, 'OCS-DEMO-2')?.id, 'other-claim');
  assert.equal(latestPortalAppointmentEvent(events, 'OCS-DEMO-3'), null);
  assert.equal(latestPortalAppointmentEvent(events, ''), null);
  assert.deepEqual(events.map((event) => event.id), originalOrder, 'selecting the latest event does not reorder persisted state');
});
