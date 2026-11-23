import test from 'node:test';
import assert from 'node:assert/strict';
import { AgencyInvitationDraftError, isReservedSyntheticInvitationEmail, normalizeAgencyInvitationDraft, normalizeAgencyInvitationDraftContent, normalizeInvitationEmail } from '../src/agency-invitation-drafts.js';

const now = Date.parse('2026-11-07T12:00:00.000Z');

test('normalizes staff invite address and accepts a bounded future expiry', () => {
  assert.equal(normalizeInvitationEmail('  Demo.Staff+ocs@Example.invalid  '), 'demo.staff+ocs@example.invalid');
  assert.deepEqual(normalizeAgencyInvitationDraft({ email: ' DEMO@EXAMPLE.INVALID ', role: 'adjuster', expiresAt: '2026-11-14T12:00:00.000Z' }, { now }), {
    email: 'demo@example.invalid', role: 'adjuster', expiresAt: '2026-11-14T12:00:00.000Z',
  });
});

test('rejects malformed, oversized, whitespace and multi-at email addresses', () => {
  for (const email of ['', 'a@b.c', 'a b@example.invalid', 'a@@example.invalid', `${'x'.repeat(250)}@example.invalid`, 'user@example..invalid']) {
    assert.throws(() => normalizeInvitationEmail(email), error => error instanceof AgencyInvitationDraftError && error.code === 'invalid_email', email);
  }
});

test('local-demo synthetic address policy accepts reserved domains and rejects real-looking mail domains', () => {
  for (const email of ['staff@example.invalid', 'staff@agency.test', 'staff@demo.example', 'staff@example.com', 'staff@example.org']) {
    assert.equal(isReservedSyntheticInvitationEmail(email), true, email);
  }
  for (const email of ['staff@agency.com', 'staff@company.org', 'staff@real.test.com', 'bad email']) {
    assert.equal(isReservedSyntheticInvitationEmail(email), false, email);
  }
});

test('requires an allowed tenant staff role and rejects portal/customer roles', () => {
  assert.throws(() => normalizeAgencyInvitationDraft({ email: 'staff@example.invalid', role: 'policyholder', expiresAt: '2026-11-14T12:00:00.000Z' }, { now }), error => error.code === 'invalid_role');
  assert.throws(() => normalizeAgencyInvitationDraft({ email: 'staff@example.invalid', role: 'admin', expiresAt: '2026-11-14T12:00:00.000Z' }, { now }), error => error.code === 'invalid_role');
});

test('requires expiry from one minute through thirty days and permits edit inheritance', () => {
  const tooSoon = new Date(now + 59_000).toISOString();
  const tooLate = new Date(now + 30 * 24 * 60 * 60 * 1000 + 1).toISOString();
  for (const expiresAt of [tooSoon, tooLate, 'not-a-date', '2026-11-07']) {
    assert.throws(() => normalizeAgencyInvitationDraft({ email: 'staff@example.invalid', role: 'assistant', expiresAt }, { now }), error => error.code === 'invalid_expiry');
  }
  assert.deepEqual(normalizeAgencyInvitationDraft({ role: 'accounting' }, { now, current: { email: 'staff@example.invalid', role: 'adjuster', expiresAt: '2026-11-14T12:00:00.000Z' } }), {
    email: 'staff@example.invalid', role: 'accounting', expiresAt: '2026-11-14T12:00:00.000Z',
  });
});
test('structural invitation validation can reconstruct an expired original while new mutation validation still enforces the time window',()=>{const fields={email:'SYNTHETIC@EXAMPLE.INVALID',role:'adjuster',expiresAt:'2026-11-08T12:00:00.000Z'},value=normalizeAgencyInvitationDraftContent(fields);assert.equal(value.email,'synthetic@example.invalid');assert.equal(value.expiresAt,fields.expiresAt);assert.throws(()=>normalizeAgencyInvitationDraft(fields,{now:now+35*86400000}),AgencyInvitationDraftError);assert.throws(()=>normalizeAgencyInvitationDraftContent({...fields,expiresAt:'invalid'}),AgencyInvitationDraftError);assert.throws(()=>normalizeAgencyInvitationDraftContent({...fields,role:'owner'}),AgencyInvitationDraftError)});
