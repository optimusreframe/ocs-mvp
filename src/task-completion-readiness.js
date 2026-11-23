export function taskCompletionReadiness(task, checklist) {
  if (!task?.checklistRequired) return { ready: true, reason: 'not-required' };
  if (!checklist || !Array.isArray(checklist.items)) return { ready: false, reason: 'not-loaded' };
  if (checklist.archived) return { ready: false, reason: 'archived' };

  const required = checklist.items.filter((item) => item?.status === 'active' && item.isRequired === true);
  if (required.length === 0) return { ready: false, reason: 'missing' };
  if (required.some((item) => item.isCompleted !== true)) return { ready: false, reason: 'incomplete' };
  return { ready: true, reason: '' };
}

export function taskCompletionReadinessMessage(reason) {
  return ({
    'not-loaded': 'Abre Checklist para revisar los pasos requeridos.',
    archived: 'Restaura la checklist activa antes de completar.',
    missing: 'Agrega al menos un paso requerido antes de completar.',
    incomplete: 'Completa todos los pasos requeridos antes de completar.',
  })[reason] || '';
}
