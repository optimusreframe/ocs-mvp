export const FORBIDDEN_PRODUCTION_MARKERS = Object.freeze([
  'x-ocs-demo-actor',
  'x-ocs-local-portal-demo',
  'x-ocs-local-mitigation-demo',
  'admin-a',
  'adjuster-a',
  'assistant-a',
  'accounting-a',
  'maria.gonzalez@example.invalid',
  '246810',
  '71111111-1111-4111-8111-111111111111',
  '71111111-1111-4111-8111-aaaaaaaaaaaa',
  '71111111-1111-4111-8111-111111111112',
  'Cartera persistida · API local',
  'local-api-claims-panel',
  '127.0.0.1:4179',
  '/__ocs/local-readiness',
  'local_offline_checker',
  'global_operator_authority',
  'Readiness y operaciones',
  'Readiness & operations',
]);

export function findProductionMarkerLeaks(artifacts, markers = FORBIDDEN_PRODUCTION_MARKERS) {
  if (!Array.isArray(artifacts) || !Array.isArray(markers)) throw new TypeError('Artifacts and markers must be arrays.');
  const containsMarker = (content, marker) => {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`).test(content);
  };
  return artifacts.flatMap((artifact) => {
    if (!artifact || typeof artifact.path !== 'string' || typeof artifact.content !== 'string') return [];
    return markers.filter((marker) => containsMarker(artifact.content, marker)).map((marker) => ({ path: artifact.path, marker }));
  });
}
