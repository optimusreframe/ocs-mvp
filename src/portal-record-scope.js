const PARTNER_SHARED_CLAIMS = new Set(['OCS-26-01482', 'OCS-26-01422']);

export function portalRecordScope(role, currentClaimId, portalEvents = [], supportTickets = []) {
  const hasCurrentClaim = typeof currentClaimId === 'string' && currentClaimId.trim().length > 0;
  const customerEvents = hasCurrentClaim ? portalEvents.filter((item) => item.relatedClaim === currentClaimId) : [];
  const customerRequests = hasCurrentClaim ? supportTickets.filter((item) =>
    item.origin === 'customer_portal' && item.relatedClaim === currentClaimId
  ) : [];
  const partnerRequests = supportTickets.filter((item) =>
    item.origin === 'mitigation_portal' && PARTNER_SHARED_CLAIMS.has(item.relatedClaim)
  );

  if (role === 'Customer') {
    return { portalEvents: customerEvents, supportTickets: customerRequests, mitigationTickets: [] };
  }
  if (role === 'Mitigation') {
    return { portalEvents: [], supportTickets: partnerRequests, mitigationTickets: partnerRequests };
  }
  if (role === 'Admin') {
    return { portalEvents: customerEvents, supportTickets: customerRequests, mitigationTickets: partnerRequests };
  }
  if (role === 'Adjuster' || role === 'Assistant') {
    return { portalEvents: customerEvents, supportTickets: customerRequests, mitigationTickets: [] };
  }
  return { portalEvents: [], supportTickets: [], mitigationTickets: [] };
}
