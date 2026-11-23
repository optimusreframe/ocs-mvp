import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { suggestEmailClaimMatches } from './email-match-suggestions.js';
import { describeEmailClaimMatchSuggestion } from './email-match-review-copy.js';

const candidates = [
  { claimId: 'OCS-26-01482', claimLabel: 'OCS-26-01482', claimReference: 'CLM-8842015', clientName: 'María Gonzalez + 1', address: '328 Lake Eola Dr · Orlando FL' },
  { claimId: 'OCS-26-01477', claimLabel: 'OCS-26-01477', claimReference: 'CLM-7710362', clientName: 'David Chen', address: '441 E Pine St · Orlando FL' },
  { claimId: 'OCS-26-01452', claimLabel: 'OCS-26-01452', claimReference: 'CLM-2264318', clientName: 'Robert Diaz + 1', address: '18 Harbor Ln · Tampa FL' },
];

test('email match suggestions explain exact carrier claim references and never auto-link', () => {
  const suggestion = suggestEmailClaimMatches({ messageText: 'Additional documents requested for CLM-8842015', claims: candidates });
  assert.equal(suggestion.status, 'suggested');
  assert.deepEqual(suggestion.candidates.map(({ claimId }) => claimId), ['OCS-26-01482']);
  assert.deepEqual(suggestion.candidates[0].evidence, ['carrier_claim_reference']);
  assert.equal(suggestion.requiresHumanReview, true);
  assert.equal(suggestion.autoLinked, false);
  assert.equal('claimId' in suggestion, false);
});

test('customer name fallback is exact and accent-insensitive, not a substring guess', () => {
  const suggestion = suggestEmailClaimMatches({ messageText: 'Email from Maria Gonzalez about documents', claims: candidates });
  assert.equal(suggestion.status, 'suggested');
  assert.deepEqual(suggestion.candidates.map(({ claimId }) => claimId), ['OCS-26-01482']);
  assert.deepEqual(suggestion.candidates[0].evidence, ['policyholder_name']);
  assert.equal(suggestEmailClaimMatches({ messageText: 'Email from Ann about documents', claims: [{ claimId: 'claim-a', clientName: 'Anna' }] }).status, 'unmatched');
});

test('exact policy number outranks a name-only suggestion and remains human-reviewed', () => {
  const suggestion = suggestEmailClaimMatches({
    messageText: 'Policy DEMO-POL-01477 · David Chen inspection confirmation',
    claims: [{ claimId: 'claim-david', claimLabel: 'OCS-26-01477', policyNumber: 'DEMO-POL-01477', clientName: 'David Chen' }],
  });
  assert.equal(suggestion.status, 'suggested');
  assert.deepEqual(suggestion.candidates[0].evidence, ['policy_number', 'policyholder_name']);
  assert.equal(suggestion.candidates[0].score, 95);
  assert.equal(suggestion.autoLinked, false);
  assert.equal(suggestion.requiresHumanReview, true);
});

test('verified contact identifiers match exactly without exposing contact values in the suggestion', () => {
  const claim = { claimId: 'claim-robert', claimLabel: 'OCS-26-01452', clientEmail: 'robert.diaz@example.invalid', clientPhone: '+1 (813) 555-0148' };
  const byEmail = suggestEmailClaimMatches({ messageText: 'From: Robert.Diaz@example.invalid · kitchen photos attached', claims: [claim] });
  assert.equal(byEmail.status, 'suggested');
  assert.deepEqual(byEmail.candidates[0].evidence, ['policyholder_email']);
  const byPhone = suggestEmailClaimMatches({ messageText: 'Call back at 813-555-0148 about the photos', claims: [claim] });
  assert.equal(byPhone.status, 'suggested');
  assert.deepEqual(byPhone.candidates[0].evidence, ['policyholder_phone']);
  assert.doesNotMatch(JSON.stringify(byEmail), /robert\.diaz|813|555/);
  assert.equal(byEmail.autoLinked, false);
});

test('contact substring collisions never create a suggestion', () => {
  const claims = [{ claimId: 'claim-a', clientEmail: 'jane@example.invalid', clientPhone: '(407) 555-0101' }];
  assert.equal(suggestEmailClaimMatches({ messageText: 'From: janedoe@example.invalid', claims }).status, 'unmatched');
  assert.equal(suggestEmailClaimMatches({ messageText: 'Call from 407-555-01010', claims }).status, 'unmatched');
});

test('multiple equal candidates and ambiguous source fixtures remain unlinked for human review', () => {
  const sharedName = [
    { claimId: 'claim-a', claimLabel: 'Claim A', clientName: 'Jordan Sample' },
    { claimId: 'claim-b', claimLabel: 'Claim B', clientName: 'Jordan Sample' },
  ];
  const tied = suggestEmailClaimMatches({ messageText: 'Jordan Sample sent an update', claims: sharedName });
  assert.equal(tied.status, 'ambiguous');
  assert.equal(tied.candidates.length, 2);
  assert.equal(tied.autoLinked, false);
  const hinted = suggestEmailClaimMatches({ messageText: 'Harbor Mitigation invoice', claims: candidates, ambiguousHint: true });
  assert.equal(hinted.status, 'ambiguous');
  assert.equal(hinted.autoLinked, false);
});

test('unmatched synthetic messages stay in classification instead of creating guessed associations', () => {
  assert.deepEqual(suggestEmailClaimMatches({ messageText: 'Water loss reported in Winter Park', claims: candidates }), {
    status: 'unmatched', candidates: [], requiresHumanReview: true, autoLinked: false,
  });
});

test('review copy distinguishes equal evidence from fixture ambiguity without an exact candidate', () => {
  assert.equal(describeEmailClaimMatchSuggestion({ status: 'ambiguous', candidates: [candidates[0], candidates[1]] }), 'Varios claims comparten evidencia; elige manualmente.');
  assert.equal(describeEmailClaimMatchSuggestion({ status: 'ambiguous', candidates: [candidates[0]] }, 'en'), 'Fixture flagged a possible match; confirm manually.');
  assert.equal(describeEmailClaimMatchSuggestion({ status: 'ambiguous', candidates: [] }), 'El fixture marca una posible coincidencia, sin evidencia exacta; clasifica manualmente.');
  assert.equal(describeEmailClaimMatchSuggestion({ status: 'suggested', candidates: [{ evidence: ['carrier_claim_reference'] }] }, 'en'), 'Exact carrier ref.');
  assert.equal(describeEmailClaimMatchSuggestion({ status: 'suggested', candidates: [{ evidence: ['policyholder_email'] }] }), 'Email exacto del titular');
  assert.equal(describeEmailClaimMatchSuggestion({ status: 'suggested', candidates: [{ evidence: ['policy_number'] }] }, 'en'), 'Exact policy number');
});

test('email workspace derives its fixture status from evidence and contains no fixed confidence percentages', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const fixtures = await readFile(new URL('./email-match-demo-fixtures.js', import.meta.url), 'utf8');
  const matcher = await readFile(new URL('./email-match-suggestions.js', import.meta.url), 'utf8');
  const view = await readFile(new URL('./email-workspace-view.js', import.meta.url), 'utf8');
  const html = await fullDemoShellHtml;
  const emailSection = html.slice(html.indexOf('<section id="email"'), html.indexOf('<!-- APPROVALS -->'));
  assert.match(source, /function emailWorkspaceViewContext\(\)\{return \{state:\{\.\.\.state,\.\.\.activeEmailThreadFlags\(\),communications:communicationsForActiveAgency\(\)\}[^}]*emailDemoClaimCandidates/);
  assert.match(view, /import \{ suggestEmailClaimMatches \} from '\.\/email-match-suggestions\.js'/);
  assert.match(view, /suggestEmailClaimMatches\(\{messageText:/);
  assert.match(source, /import\('\.\/email-workspace-view\.js'\)/);
  assert.match(view, /import\('\.\/email-match-review-copy\.js'\)\.then/);
  assert.match(view, /\['ambiguous','unmatched'\]\.includes\(row\.dataset\.emailMatchDisposition\)/);
  assert.doesNotMatch(source, /AI match confidence|Match\\s\+\\d\+%/i);
  assert.doesNotMatch(emailSection, /AI match confidence \d+%|Match \d+%/i);
  assert.match(html, /suggested claim match, review required/i);
  assert.doesNotMatch(html, /claim match \d+%|match \d+%/i);
  assert.match(matcher, /policyholder_email/);
  assert.match(matcher, /policyholder_phone/);
  assert.match(matcher, /policy_number/);
  assert.match(source, /if\(import\.meta\.env\.DEV\)[\s\S]*?import\('\.\/email-match-demo-fixtures\.js'\)/);
  assert.ok(fixtures.includes('emailDemoClaimIdentifiers') && fixtures.includes('robert.diaz@example.invalid') && fixtures.includes("policyNumber:'DEMO-POL-01477'"));
  assert.ok(source.includes("clientEmail:localClient?.email||''") && source.includes("clientPhone:localClient?.phone||''"));
  assert.ok(source.includes("ensureClient(customer,identity?.clientEmail||'')") && source.includes('client.phone=identity.clientPhone'));
  assert.ok(source.includes('claim.policyNumber=identity.policyNumber'));
  assert.ok(html.includes('from robert.diaz@example.invalid'));
  assert.ok(html.includes('Policy DEMO-POL-01477'));
});
