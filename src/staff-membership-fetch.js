// The server derives the actor from the session. This header binds a request to
// the membership the user selected on screen if another tab switches sessions.
export function staffMembershipFetch(fetchImpl, membershipId) {
  return (path, options = {}) => fetchImpl(path, {
    ...options,
    headers: { ...Object.fromEntries(new Headers(options.headers)), 'x-ocs-expected-membership-id': membershipId },
  });
}
