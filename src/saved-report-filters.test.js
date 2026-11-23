import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSavedReportFilters, savedReportFilters, savedReportFiltersFromForm, savedReportFormValues, summarizeSavedReportFilters } from './saved-report-filters.js';

test('saved report filters normalize to the supported report controls', () => {
  assert.deepEqual(normalizeSavedReportFilters({ period: '30', adjuster: 'Alex Parker', type: 'Wind', state: 'GA' }), {
    period: '30', adjuster: 'Alex Parker', type: 'Wind', state: 'GA',
  });
  assert.deepEqual(normalizeSavedReportFilters({ period: 'unknown', adjuster: 'private name', type: 'Other', state: 'ZZ' }), {
    period: '90', adjuster: 'all', type: 'all', state: 'all',
  });
});

test('saved report summaries and edit form values round trip', () => {
  const filterValues = { period: 'ytd', adjuster: 'Morgan Lee', type: 'Fire', state: 'FL' };
  const summary = summarizeSavedReportFilters(filterValues);
  assert.equal(summary, 'Year to date · Morgan Lee · Fire · Florida');
  assert.deepEqual(savedReportFormValues({ filterValues }), {
    period: 'Year to date', adjuster: 'Morgan Lee', claimType: 'Fire', state: 'Florida',
  });
  assert.deepEqual(savedReportFiltersFromForm(savedReportFormValues({ filterValues })), filterValues);
});

test('previously saved text-only reports restore their filters safely', () => {
  assert.deepEqual(savedReportFilters({ filters: 'Last 30 days · Alex Parker · Water · Georgia' }), {
    period: '30', adjuster: 'Alex Parker', type: 'Water', state: 'GA',
  });
  assert.deepEqual(savedReportFilters({ filters: 'malformed legacy value' }), {
    period: '90', adjuster: 'all', type: 'all', state: 'all',
  });
});
