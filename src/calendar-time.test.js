import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDateKey, calendarDateTimeInput, calendarInputToUtc } from './calendar-time.js';

test('calendar wall time round trips in UTC and a non-UTC agency zone', () => {
  assert.equal(calendarInputToUtc('2026-10-27T10:00', 'UTC'), '2026-10-27T10:00:00.000Z');
  assert.equal(calendarInputToUtc('2026-01-15T10:00', 'America/New_York'), '2026-01-15T15:00:00.000Z');
  assert.equal(calendarDateTimeInput('2026-01-15T15:00:00.000Z', 'America/New_York'), '2026-01-15T10:00');
  assert.equal(calendarDateKey('2026-01-15T02:00:00.000Z', 'America/Los_Angeles'), '2026-01-14');
});

test('spring-forward gaps and invalid calendar values fail clearly', () => {
  assert.throws(() => calendarInputToUtc('2026-03-08T02:30', 'America/New_York'), /no existe por el cambio de horario/);
  assert.throws(() => calendarInputToUtc('2026-02-30T10:00', 'UTC'), /fecha y hora local válida/);
  assert.throws(() => calendarInputToUtc('2026-10-27T24:00', 'UTC'), /fecha y hora local válida/);
});

test('ambiguous fall-back wall times choose the earlier matching instant consistently', () => {
  assert.equal(calendarInputToUtc('2026-11-01T01:30', 'America/New_York'), '2026-11-01T05:30:00.000Z');
});
for(const [wall,zone,earlier,later]of [
 ['2026-10-25T02:30','Europe/Berlin','2026-10-25T00:30:00.000Z','2026-10-25T01:30:00.000Z'],
 ['2026-04-05T02:30','Australia/Sydney','2026-04-04T15:30:00.000Z','2026-04-04T16:30:00.000Z'],
 ['2026-04-05T01:45','Australia/Lord_Howe','2026-04-04T14:45:00.000Z','2026-04-04T15:15:00.000Z'],
 ['2026-11-01T01:30','America/New_York','2026-11-01T05:30:00.000Z','2026-11-01T06:30:00.000Z'],
 ['2026-11-01T01:30','America/Los_Angeles','2026-11-01T08:30:00.000Z','2026-11-01T09:30:00.000Z'],
])test('Calendar fold picks earliest matching occurrence for '+zone,()=>{assert.equal(calendarDateTimeInput(earlier,zone),wall);assert.equal(calendarDateTimeInput(later,zone),wall);assert.equal(calendarInputToUtc(wall,zone),earlier)});
for(const date of ['0001-01-15T10:00','0099-12-31T10:00'])test('Calendar valid early civil year roundtrips with four digits '+date,()=>{assert.equal(calendarInputToUtc(date,'UTC'),date+':00.000Z');assert.equal(calendarDateTimeInput(date+':00.000Z','UTC'),date);assert.equal(calendarDateKey(date+':00.000Z','UTC'),date.slice(0,10))});
for(const [wall,zone]of [['2026-03-29T02:30','Europe/Berlin'],['2026-10-04T02:15','Australia/Lord_Howe'],['2011-12-30T10:00','Pacific/Apia']])test('Calendar rejects missing civil time or skipped day '+wall+' '+zone,()=>assert.throws(()=>calendarInputToUtc(wall,zone),/no existe/));
