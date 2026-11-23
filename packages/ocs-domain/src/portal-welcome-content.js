const INTERNAL_DRAFT_FOOTERS = [
  'This message is a draft for staff review.',
  'Este mensaje es un borrador para revisión del personal.',
];

export function portalWelcomeCustomerCopy(content) {
  if (typeof content !== 'string' || content.length > 4000) throw new TypeError('Welcome content is invalid.');
  let projected = content.trimEnd();
  for (const footer of INTERNAL_DRAFT_FOOTERS) {
    const escaped = footer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    projected = projected.replace(new RegExp(`(?:\\r?\\n){0,2}${escaped}$`, 'i'), '').trimEnd();
  }
  return projected;
}
