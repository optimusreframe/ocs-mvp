// Fixed synthetic identities for local demos only. This is not authentication.
export const demoActors = Object.freeze({
  'admin-a': { id: '81111111-1111-4111-8111-111111111111', agencyId: '11111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-111111111111', role: 'agency_admin' },
  'adjuster-a': { id: '81111111-1111-4111-8111-aaaaaaaaaaaa', agencyId: '11111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-aaaaaaaaaaaa', role: 'adjuster' },
  'assistant-a': { id: '81111111-1111-4111-8111-111111111112', agencyId: '11111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-111111111112', role: 'assistant' },
  'accounting-a': { id: '81111111-1111-4111-8111-111111111113', agencyId: '11111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-111111111113', role: 'accounting' },
  'adjuster-b': { id: '81111111-1111-4111-8111-222222222222', agencyId: '11111111-1111-4111-8111-222222222222', membershipId: '71111111-1111-4111-8111-222222222222', role: 'adjuster' },
});

export function demoActorFromRequest(request) {
  const key = request.headers['x-ocs-demo-actor'];
  return typeof key === 'string' ? demoActors[key] ?? null : null;
}
