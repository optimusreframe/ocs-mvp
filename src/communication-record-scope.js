export function communicationRecordsForAgency(records, agencyId, defaultAgencyId) {
  if (!Array.isArray(records) || typeof agencyId !== 'string' || !agencyId || typeof defaultAgencyId !== 'string' || !defaultAgencyId) return [];
  return records.filter(record => record && typeof record === 'object'
    && (record.agencyId || defaultAgencyId) === agencyId);
}

export function scopeCommunicationRecord(record, agencyId) {
  if (!record || typeof record !== 'object' || Array.isArray(record) || typeof agencyId !== 'string' || !agencyId) return null;
  return { ...record, agencyId };
}
