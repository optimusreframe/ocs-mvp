const emptyStaffClientRecords = Object.freeze({
  properties: null,
  policies: null,
  accessPolicy: null,
  policyDocuments: null,
  claimDocuments: null,
});

export function redactStaffClientRecordsForDeniedRead(records, kind) {
  if (!['clients', 'documents'].includes(kind)) throw new TypeError('A supported staff client record scope is required.');
  if (kind === 'clients') return { ...emptyStaffClientRecords };
  return {
    ...(records ?? emptyStaffClientRecords),
    policyDocuments: null,
    claimDocuments: null,
  };
}
