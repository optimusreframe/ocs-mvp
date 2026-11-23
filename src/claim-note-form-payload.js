export function buildClaimNoteFormPayload({ title, body, classification }, { editing = false } = {}) {
  const payload = { title, body };
  if (classification !== undefined && classification !== null && classification !== '') {
    payload.classification = classification;
  } else if (!editing) {
    payload.classification = 'internal';
  }
  return payload;
}
