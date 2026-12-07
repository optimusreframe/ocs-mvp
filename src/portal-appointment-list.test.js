import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { formatPortalAppointmentRange, portalAppointmentStatusLabel } from './portal-appointment-list.js';

const previousTimezone = process.env.TZ;
before(() => {
  process.env.TZ = 'America/New_York';
});
after(() => {
  if (previousTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = previousTimezone;
});

test('appointment status labels are bilingual and fail closed for unknown status values', () => {
  assert.equal(portalAppointmentStatusLabel('scheduled', 'es'), 'Programada');
  assert.equal(portalAppointmentStatusLabel('cancelled', 'en'), 'Cancelled');
  assert.equal(portalAppointmentStatusLabel('private', 'en'), 'Status unavailable');
  assert.equal(portalAppointmentStatusLabel('private', 'es'), 'Estado no disponible');
});

test('appointment date range validates ordered timestamps and renders in the selected locale', () => {
  const appointment = { startsAt: '2026-11-08T14:00:00.000Z', endsAt: '2026-11-08T15:00:00.000Z' };
  assert.equal(formatPortalAppointmentRange(appointment, 'en'), 'Nov 8, 2026, 9:00 AM GMT-05:00 – Nov 8, 2026, 10:00 AM GMT-05:00');
  assert.equal(formatPortalAppointmentRange(appointment, 'es'), '8 nov 2026, 9:00 a.m. GMT-05:00 – 8 nov 2026, 10:00 a.m. GMT-05:00');
  assert.equal(formatPortalAppointmentRange({ ...appointment, endsAt: appointment.startsAt }, 'en'), 'Time unavailable');
  assert.equal(formatPortalAppointmentRange({ ...appointment, startsAt: 'invalid' }, 'es'), 'Horario no disponible');
});

test('appointment date range identifies the local offset on both sides of a DST transition', () => {
  const appointment = { startsAt: '2026-03-08T06:30:00.000Z', endsAt: '2026-03-08T07:30:00.000Z' };
  assert.equal(formatPortalAppointmentRange(appointment, 'en'), 'Mar 8, 2026, 1:30 AM GMT-05:00 – Mar 8, 2026, 3:30 AM GMT-04:00');
  assert.equal(formatPortalAppointmentRange(appointment, 'es'), '8 mar 2026, 1:30 a.m. GMT-05:00 – 8 mar 2026, 3:30 a.m. GMT-04:00');
});

test('appointment date range keeps each local date when the interval crosses midnight', () => {
  const appointment = { startsAt: '2026-01-02T04:30:00.000Z', endsAt: '2026-01-02T05:30:00.000Z' };
  assert.equal(formatPortalAppointmentRange(appointment, 'en'), 'Jan 1, 2026, 11:30 PM GMT-05:00 – Jan 2, 2026, 12:30 AM GMT-05:00');
  assert.equal(formatPortalAppointmentRange(appointment, 'es'), '1 ene 2026, 11:30 p.m. GMT-05:00 – 2 ene 2026, 12:30 a.m. GMT-05:00');
});
