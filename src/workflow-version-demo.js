export function createWorkflowDraftFromVersion(snapshot, { id, now = Date.now() } = {}) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  if (typeof id !== 'string' || !id.trim() || typeof snapshot.name !== 'string' || !snapshot.name.trim()) return null;
  if (!Number.isInteger(snapshot.version) || snapshot.version < 1 || typeof snapshot.initialStage !== 'string') return null;
  if (!Array.isArray(snapshot.stages) || snapshot.stages.length < 2 || !Array.isArray(snapshot.transitions)) return null;
  if (!snapshot.stages.every((stage) => stage && typeof stage.key === 'string' && stage.key.trim() && typeof stage.label === 'string' && stage.label.trim())) return null;
  const stageKeys = new Set(snapshot.stages.map((stage) => stage.key));
  if (stageKeys.size !== snapshot.stages.length || !stageKeys.has(snapshot.initialStage)) return null;
  if (!snapshot.transitions.every((edge) => edge && typeof edge.key === 'string' && edge.key.trim() && typeof edge.from === 'string' && typeof edge.to === 'string' && stageKeys.has(edge.from) && stageKeys.has(edge.to) && edge.from !== edge.to && Array.isArray(edge.requiredDocumentTypes) && edge.requiredDocumentTypes.every((type) => typeof type === 'string' && type.trim()))) return null;
  if (new Set(snapshot.transitions.map((edge) => edge.key)).size !== snapshot.transitions.length) return null;

  return {
    id,
    name: `${snapshot.name} · borrador desde v${snapshot.version}`,
    initialStage: snapshot.initialStage,
    stages: snapshot.stages.map(({ key, label }) => ({ key, label })),
    transitions: snapshot.transitions.map(({ key, from, to, requiredDocumentTypes }) => ({ key, from, to, requiredDocumentTypes: [...requiredDocumentTypes] })),
    status: 'draft',
    version: 1,
    createdAt: now,
    updatedAt: now,
    restoredFromVersion: snapshot.version,
  };
}
