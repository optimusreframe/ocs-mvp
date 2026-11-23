export function customerRecordMatchesId(record, expectedId) {
  return Boolean(expectedId && record && record.id === expectedId);
}

export function customerRecordsBelongToClient(records, clientId) {
  return Boolean(clientId && Array.isArray(records) && records.every((record) => record && record.clientId === clientId));
}
