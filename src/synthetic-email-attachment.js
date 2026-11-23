const PDF_OBJECTS = Object.freeze([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  null,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
]);

function pdfText(value) {
  return String(value).replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

/** Create a fixed, clearly synthetic one-page PDF; never includes inbox or attachment data. */
export function createSyntheticEmailAttachmentPdf(language = 'es') {
  const lines = language === 'en'
    ? ['OCS DEMO SYNTHETIC ATTACHMENT', 'Sample file generated locally for interface review.', 'No file was received from Gmail.', 'No external service was contacted.', 'This is not a customer or claim document.']
    : ['ADJUNTO SINTETICO OCS DEMO', 'Archivo de muestra generado localmente para revisar la interfaz.', 'No se recibio archivo de Gmail.', 'No se contacto servicio externo.', 'No es un documento de cliente ni de claim.'];
  const commands = ['BT', '/F1 16 Tf', '50 740 Td'];
  lines.forEach((line, index) => {
    if (index) commands.push('0 -28 Td', '/F1 11 Tf');
    commands.push(`(${pdfText(line)}) Tj`);
  });
  commands.push('ET');
  const stream = commands.join('\n');
  const objects = PDF_OBJECTS.map((object, index) => index === 3
    ? `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    : object);
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return pdf;
}

export function downloadSyntheticEmailAttachment({ document = globalThis.document, URLImpl = globalThis.URL, BlobImpl = globalThis.Blob, language = 'es' } = {}) {
  if (!document?.createElement || typeof URLImpl?.createObjectURL !== 'function' || typeof BlobImpl !== 'function') return false;
  const url = URLImpl.createObjectURL(new BlobImpl([createSyntheticEmailAttachmentPdf(language)], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ocs-demo-synthetic-attachment.pdf';
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  globalThis.setTimeout(() => URLImpl.revokeObjectURL(url), 0);
  return true;
}
