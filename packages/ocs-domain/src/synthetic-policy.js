export const SYNTHETIC_POLICY_SAMPLE = Object.freeze({
  fileName: 'ocs-policy-sample-demo.pdf',
  mediaType: 'application/pdf',
  byteSize: 1024,
});

/** Deterministic, explicitly fictional PDF fixture used only by local demos. */
export function createSyntheticPolicyPdf() {
  const header = '%PDF-1.4\n';
  const stream = 'BT /F1 16 Tf 48 760 Td (OCS DEMO ONLY - NOT A REAL POLICY) Tj 0 -28 Td /F1 11 Tf (Synthetic sample. No real client, policy, or mortgage data.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${new TextEncoder().encode(stream).length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = header;
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(new TextEncoder().encode(pdf).length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = new TextEncoder().encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const bytes = new TextEncoder().encode(pdf);
  if (bytes.length > SYNTHETIC_POLICY_SAMPLE.byteSize) throw new Error('Synthetic policy fixture exceeds its declared size');
  const padded = new Uint8Array(SYNTHETIC_POLICY_SAMPLE.byteSize);
  padded.fill(0x20);
  padded.set(bytes);
  return padded;
}
