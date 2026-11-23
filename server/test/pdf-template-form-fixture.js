import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { createHash, randomUUID } from 'node:crypto';
export async function syntheticPdfForm() {
  const doc = await PDFDocument.create();
  doc.setTitle('OCS synthetic source form');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const form = doc.getForm();
  for (const [index, entries] of [[['Client Name', 'Client name'], ['Claim Number', 'Claim number']], [['Loss Region', 'Loss region']]].entries()) {
    const page = doc.addPage([612, 792]);
    page.drawText('OCS - SYNTHETIC SOURCE FORM', { x: 54, y: 738, size: 18, font });
    page.drawText(`Page ${index + 1} - private local test only`, { x: 54, y: 712, size: 10, font });
    entries.forEach(([name, label], row) => {
      const y = 640 - row * 90;
      page.drawText(label, { x: 54, y: y + 38, size: 11, font });
      const field = form.createTextField(name);
      field.addToPage(page, { x: 54, y, width: 480, height: 30, font, borderWidth: 1, borderColor: rgb(.3, .3, .3) });
      field.setFontSize(12);
      field.enableRequired();
    });
  }
  form.updateFieldAppearances(font);
  const bytes = await doc.save({ useObjectStreams: false });
  return { bytes, source: { id: randomUUID(), version: 1, sha256: createHash('sha256').update(bytes).digest('hex') } };
}
export const syntheticMappings = () => [
  { pdfField: 'Client Name', sourceField: 'client.name' },
  { pdfField: 'Claim Number', sourceField: 'claim.number' },
  { pdfField: 'Loss Region', sourceField: 'claim.region' },
];
export const syntheticContext = () => ({ client: { name: 'María López - SYNTHETIC' }, claim: { number: 'OCS-SYNTH-2115', region: 'FL' } });
