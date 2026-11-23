import { renderDocumentTemplatePdf } from '../packages/ocs-domain/src/document-templates.js';

const safeFileToken = (value) => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 48) || 'demo';
const inertText = (value) => String(value ?? '').replaceAll('{{', '{').replaceAll('}}', '}');

/** Build a downloadable, text-only PDF from current mapped demo values; never fills an uploaded/legal PDF. */
export function renderMappedDocumentDemoPdf({ template, claimId, fields, language = 'es' }) {
  if (typeof template !== 'string' || !template.trim() || template.length > 120) throw new Error('Selecciona un template demo válido.');
  if (typeof claimId !== 'string' || !claimId.trim() || claimId.length > 120) throw new Error('Selecciona un claim demo válido.');
  if (!Array.isArray(fields) || fields.length < 1 || fields.length > 100) throw new Error('El mapeo debe contener entre 1 y 100 campos.');

  const normalized = fields.map((field) => {
    const pdfField = String(field?.pdfField ?? '').trim();
    const value = String(field?.value ?? '');
    if (!pdfField || pdfField.length > 120 || value.length > 2000) throw new Error('Completa nombres y valores válidos para los campos mapeados.');
    return { pdfField, value };
  });
  const keys = normalized.map(({ pdfField }) => pdfField.toLocaleLowerCase('en-US'));
  if (new Set(keys).size !== keys.length) throw new Error('Cada campo PDF debe tener un nombre único.');

  const english = language === 'en';
  const content = [
    `${english ? 'Template' : 'Plantilla'}: ${inertText(template)}`,
    `Claim: ${inertText(claimId)}`,
    '',
    ...normalized.map(({ pdfField, value }) => `${inertText(pdfField)}: ${inertText(value)}`),
    '',
    english
      ? 'Synthetic OCS DEMO document. This is not a legal document or a file ready for signature.'
      : 'Documento sintético OCS DEMO. No es un documento legal ni un archivo listo para firmar.',
  ].join('\n');
  const artifact = renderDocumentTemplatePdf(
    { name: template, documentType: 'mapped_demo', content },
    {
      agency: { name: 'OCS · DEMO' },
      client: { name: english ? 'Synthetic data · DEMO' : 'Datos sintéticos · DEMO' },
      claim: { number: claimId, lossDate: 'DEMO', lossType: 'DEMO', region: 'DEMO' },
    },
  );
  return {
    ...artifact,
    filename: `ocs-${safeFileToken(template)}-${safeFileToken(claimId)}-demo.pdf`,
  };
}
