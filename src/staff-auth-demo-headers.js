export function staffDemoActorHeaders(actor, headers = {}) {
  return { 'x-ocs-demo-actor': actor, ...headers };
}
