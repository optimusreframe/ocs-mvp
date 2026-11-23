export function toggleEmailThreadFlag(flags, threadId) {
  if (typeof threadId !== 'string' || !threadId.trim()) throw new TypeError('A stable email thread ID is required.');
  const next = { ...(flags && typeof flags === 'object' ? flags : {}) };
  if (next[threadId] === true) delete next[threadId];
  else next[threadId] = true;
  return next;
}

export function isEmailThreadFlagged(flags, threadId) {
  return Boolean(threadId && flags && typeof flags === 'object' && flags[threadId] === true);
}
