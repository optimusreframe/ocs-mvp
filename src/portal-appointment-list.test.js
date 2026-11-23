import assert from 'node:assert/strict';
import test from 'node:test';
import { formatPortalAppointmentRange, portalAppointmentStatusLabel } from './portal-appointment-list.js';

test('appointment status labels are bilingual and fail closed for unknown status values', () => {
  assert.equal(portalAppointmentStatusLabel('scheduled', 'es'), 'Programada');
  assert.equal(portalAppointmentStatusLabel('cancelled', 'en'), 'Cancelled');
  assert.equal(portalAppointmentStatusLabel('private', 'en'), 'Status unavailable');
  assert.equal(portalAppointmentStatusLabel('private', 'es'), 'Estado no disponible');
});

test('appointment date range validates ordered timestamps and renders in the selected locale', () => {
  const appointment = { startsAt: '2026-11-08T14:00:00.000Z', endsAt: '2026-11-08T15:00:00.000Z' };
  assert.match(formatPortalAppointmentRange(appointment, 'en'), /Nov 8, 2026/);
  assert.match(formatPortalAppointmentRange(appointment, 'es'), /8 nov 2026/i);
  assert.equal(formatPortalAppointmentRange({ ...appointment, endsAt: appointment.startsAt }, 'en'), 'Time unavailable');
});
