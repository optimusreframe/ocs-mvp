const taskLeadIns = [
  /^\s*(?:please\s+)?(?:create|make|assign|schedule)\s+(?:an?\s+)?(?:internal\s+)?(?:task|follow[ -]?up)\s*(?:to|for|about|:|-)?\s*/i,
  /^\s*(?:por favor\s+)?(?:crea|crear|asigna|programa)\s+(?:una?\s+)?(?:tarea|seguimiento)\s*(?:para|sobre|acerca de|:|-)?\s*/i,
];

/** Build a bounded, human-editable title from an explicit task request. */
export function assistantTaskProposalTitle(prompt) {
  if (typeof prompt !== 'string') return 'Tarea interna sugerida por OCS Assistant';
  let title = prompt.trim();
  for (const pattern of taskLeadIns) title = title.replace(pattern, '');
  title = title.replace(/^[\s:;,.!?–—-]+|[\s:;,.!?–—-]+$/g, '').replace(/\s+/g, ' ');
  if (!title) return 'Tarea interna sugerida por OCS Assistant';
  return `Tarea · ${title}`.slice(0, 160);
}

