import { DomainError } from './errors.js';

const keyPattern = /^[a-z][a-z0-9_-]{0,39}$/;
const allowedPlaceholders = new Set([
  'agency.name', 'client.name', 'claim.number', 'claim.lossDate',
  'claim.lossType', 'claim.region',
]);
const allowedDocumentFieldSources = new Set([...allowedPlaceholders]);
const fail = (message) => { throw new DomainError('VALIDATION_ERROR', message, 400); };

/** Validate a draft-only, plain-text document template; placeholders are data, never code. */
export function validateDocumentTemplate(input, current = {}) {
  const name = String(input.name ?? current.name ?? '').trim();
  const documentType = String(input.documentType ?? current.documentType ?? '').trim();
  const content = String(input.content ?? current.content ?? '').replace(/\r\n?/g, '\n');
  if (!name || name.length > 120) fail('Template name must contain 1–120 characters.');
  if (!keyPattern.test(documentType)) fail('Document type must be a valid key.');
  if (!content.trim() || content.length > 20000) fail('Template content must contain 1–20,000 characters.');
  const placeholders = [...content.matchAll(/{{\s*([^{}]+?)\s*}}/g)].map((match) => match[1].trim());
  const withoutCompletePlaceholders = content.replace(/{{\s*[^{}]+?\s*}}/g, '');
  if (withoutCompletePlaceholders.includes('{{') || withoutCompletePlaceholders.includes('}}')) fail('Template contains an incomplete placeholder.');
  const unknown = [...new Set(placeholders.filter((key) => !allowedPlaceholders.has(key)))];
  if (unknown.length) fail('Template contains an unsupported placeholder.');
  return { name, documentType, content, placeholders: [...new Set(placeholders)] };
}

/** Render only against an explicit, allowlisted context and return inert text for preview. */
export function renderDocumentTemplate(template, context) {
  const normalized = validateDocumentTemplate(template);
  const valueFor = (key) => {
    const [scope, field] = key.split('.');
    const value = context?.[scope]?.[field];
    return typeof value === 'string' ? value : '';
  };
  const content = normalized.content.replace(/{{\s*([^{}]+?)\s*}}/g, (_match, rawKey) => valueFor(rawKey.trim()));
  return { content, missingValues: normalized.placeholders.filter((key) => !valueFor(key).trim()) };
}

/** Validate the allowlisted source fields used by a tenant-owned template mapping. */
export function validateDocumentFieldMappings(input = []) {
  if (!Array.isArray(input) || input.length > 100) fail('Field mappings must be an array with at most 100 entries.');
  const seen = new Set();
  return input.map((mapping) => {
    if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) fail('Each field mapping must be an object.');
    const pdfField = String(mapping.pdfField ?? '').trim();
    const sourceField = String(mapping.sourceField ?? '').trim();
    if (!pdfField || pdfField.length > 120) fail('Mapped PDF field must contain 1–120 characters.');
    if (!allowedDocumentFieldSources.has(sourceField)) fail('A document field source is not supported.');
    const key = pdfField.toLocaleLowerCase('en-US');
    if (seen.has(key)) fail('Mapped PDF field names must be unique.');
    seen.add(key);
    return { pdfField, sourceField };
  });
}

/** Resolve configured mappings only against the supplied allowlisted context. */
export function resolveDocumentFieldMappings(mappings, context) {
  return validateDocumentFieldMappings(mappings).map((mapping) => {
    const [scope, field] = mapping.sourceField.split('.');
    const value = context?.[scope]?.[field];
    return { ...mapping, value: typeof value === 'string' ? value : '' };
  });
}

const winAnsiExtras = new Map([[0x20ac,0x80],[0x201a,0x82],[0x0192,0x83],[0x201e,0x84],[0x2026,0x85],[0x2020,0x86],[0x2021,0x87],[0x02c6,0x88],[0x2030,0x89],[0x0160,0x8a],[0x2039,0x8b],[0x0152,0x8c],[0x017d,0x8e],[0x2018,0x91],[0x2019,0x92],[0x201c,0x93],[0x201d,0x94],[0x2022,0x95],[0x2013,0x96],[0x2014,0x97],[0x02dc,0x98],[0x2122,0x99],[0x0161,0x9a],[0x203a,0x9b],[0x0153,0x9c],[0x017e,0x9e],[0x0178,0x9f]]);
const toWinAnsiHex = (value) => [...value].map((character) => {
  const code = character.codePointAt(0);
  const byte = code >= 0x20 && code <= 0x7e || code >= 0xa0 && code <= 0xff ? code : winAnsiExtras.get(code) ?? 0x3f;
  return byte.toString(16).padStart(2, '0');
}).join('').toUpperCase();

function wrapTextLine(line, width = 92) {
  const chars = [...line]; const wrapped = [];
  while (chars.length > width) {
    let boundary = width;
    for (let index = width; index > Math.floor(width * 0.55); index--) if (/\s/.test(chars[index - 1])) { boundary = index; break; }
    wrapped.push(chars.splice(0, boundary).join('').trimEnd());
    while (/\s/.test(chars[0] ?? '')) chars.shift();
  }
  wrapped.push(chars.join(''));
  return wrapped;
}

/** Create a text-only synthetic PDF artifact. Template text is hex encoded, never PDF instructions. */
export function renderDocumentTemplatePdf(template, context) {
  const rendered = renderDocumentTemplate(template, context);
  const lines = ['OCS · DEMO · DOCUMENTO SINTÉTICO', '', ...rendered.content.split('\n').flatMap((line) => wrapTextLine(line))];
  const linesPerPage = 48;
  const pages = [];
  for (let offset = 0; offset < lines.length; offset += linesPerPage) pages.push(lines.slice(offset, offset + linesPerPage));
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_page, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  pages.forEach((pageLines, index) => {
    const pageId = 4 + index * 2; const contentId = pageId + 1;
    const commands = ['BT', '/F1 10 Tf', '54 744 Td', '14 TL', ...pageLines.map((line) => `<${toWinAnsiHex(line)}> Tj T*`), `<${toWinAnsiHex(`OCS · DEMO · página ${index + 1} de ${pages.length}`)}> Tj`, 'ET'].join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
    objects.push(`<< /Length ${new TextEncoder().encode(commands).length} >>\nstream\n${commands}\nendstream`);
  });
  let document = '%PDF-1.4\n%OCS-DEMO\n'; const offsets = [0];
  objects.forEach((body, index) => { offsets.push(new TextEncoder().encode(document).length); document += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xrefOffset = new TextEncoder().encode(document).length;
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return { bytes: new TextEncoder().encode(document), pages: pages.length, missingValues: rendered.missingValues };
}

export const DOCUMENT_TEMPLATE_PREVIEW_CONTEXT = Object.freeze({
  agency: Object.freeze({ name: 'Coastal Adjusting · DEMO' }),
  client: Object.freeze({ name: 'Jordan Rivera · DEMO' }),
  claim: Object.freeze({ number: 'OCS-DEMO-1042', lossDate: '2026-06-14', lossType: 'water', region: 'FL' }),
});
