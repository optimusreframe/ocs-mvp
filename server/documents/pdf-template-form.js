import { createHash } from 'node:crypto';
import { PDFDocument, PDFDict, PDFArray, PDFName, PDFTextField, StandardFonts } from 'pdf-lib';
import { validateDocumentFieldMappings, resolveDocumentFieldMappings } from '../../packages/ocs-domain/src/document-templates.js';

export const PDF_TEMPLATE_FORM_PROFILE = 'acroform-text-v1';
export const PDF_TEMPLATE_LIMITS = Object.freeze({ sourceBytes: 2097152, outputBytes: 4194304, pages: 20, fields: 100, widgets: 100, valueLength: 2000 });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const name = value => value instanceof PDFName ? value.decodeText() : null;
const key = PDFName.of;
const closed = (v, keys) => v && Object.getPrototypeOf(v) === Object.prototype && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(Object.getOwnPropertyDescriptor(v, k) ?? {}, 'value'));
export class PdfTemplateFormError extends Error {
  constructor(code) { super(code); this.name = 'PdfTemplateFormError'; this.code = code; }
}
const fail = code => { throw new PdfTemplateFormError(code); };
function sourceInput(input, fields) {
  if (!closed(input, fields) || !(input.bytes instanceof Uint8Array) || input.bytes.buffer instanceof SharedArrayBuffer || input.bytes.byteLength < 8 || input.bytes.byteLength > PDF_TEMPLATE_LIMITS.sourceBytes) fail('PDF_TEMPLATE_INPUT');
  const ref = input.source;
  if (!closed(ref, ['id', 'version', 'sha256']) || typeof ref.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ref.id) || !Number.isSafeInteger(ref.version) || ref.version < 1 || ref.version > 2147483647 || typeof ref.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(ref.sha256)) fail('PDF_TEMPLATE_INPUT');
  const bytes = Uint8Array.from(input.bytes), source = Object.freeze({ id: ref.id, version: ref.version, sha256: ref.sha256 });
  if (hash(bytes) !== source.sha256) fail('PDF_TEMPLATE_SOURCE_CHANGED');
  if (Buffer.from(bytes.subarray(0, 5)).toString() !== '%PDF-') fail('PDF_TEMPLATE_INVALID');
  return { bytes, source };
}
const forbidden = new Set(['A', 'AA', 'OpenAction', 'JS', 'JavaScript', 'XFA', 'EmbeddedFiles', 'EF', 'AF', 'Collection', 'Perms', 'ByteRange', 'RichMediaContent', 'RichMediaSettings']);
async function loadSource(bytes) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: false, throwOnInvalidObject: true, updateMetadata: false });
  if (doc.isEncrypted || doc.getPageCount() < 1 || doc.getPageCount() > PDF_TEMPLATE_LIMITS.pages) fail('PDF_TEMPLATE_UNSUPPORTED');
  // Reject active content rather than silently stripping it or claiming sanitization.
  const pending = doc.context.enumerateIndirectObjects().map(([, object]) => object), checked = new Set();
  while (pending.length) {
    const object = pending.pop();
    if (!object || checked.has(object)) continue;
    checked.add(object);
    if (checked.size > 100000) fail('PDF_TEMPLATE_LIMIT');
    if (object instanceof PDFArray) { pending.push(...object.asArray()); continue; }
    const dict = object instanceof PDFDict ? object : object?.dict;
    if (!(dict instanceof PDFDict)) continue;
    for (const [k, value] of dict.entries()) {
      if (forbidden.has(k.decodeText()) || ['Sig', 'Filespec', 'EmbeddedFile', 'RichMedia', '3D', 'Movie', 'Sound', 'PS'].includes(name(value))) fail('PDF_TEMPLATE_UNSUPPORTED');
      pending.push(value);
    }
  }
  const form = doc.getForm(), fields = form.getFields();
  if (!fields.length || fields.length > PDF_TEMPLATE_LIMITS.fields) fail('PDF_TEMPLATE_UNSUPPORTED');
  const names = new Set(), widgetOwners = new Map(), descriptors = [];
  for (const field of fields) {
    const fieldName = field.getName();
    if (!(field instanceof PDFTextField) || fieldName !== fieldName.trim() || !fieldName.length || fieldName.length > 120 || /[\u0000-\u001f\u007f]/.test(fieldName) || names.has(fieldName.toLocaleLowerCase('en-US'))) fail('PDF_TEMPLATE_UNSUPPORTED');
    names.add(fieldName.toLocaleLowerCase('en-US'));
    if (field.isMultiline() || field.isPassword() || field.isFileSelector() || field.isRichFormatted() || field.isCombed() || field.isReadOnly() || field.getText() || field.acroField.getInheritableAttribute(key('DV'))?.decodeText()) fail('PDF_TEMPLATE_UNSUPPORTED');
    const widgets = field.acroField.getWidgets();
    if (!widgets.length) fail('PDF_TEMPLATE_INVALID');
    for (const widget of widgets) {
      if (widgetOwners.has(widget.dict) || (widget.dict !== field.acroField.dict && (widget.dict.get(key('Parent')) !== field.ref || ['T', 'FT', 'V', 'DV'].some(k => widget.dict.has(key(k)))))) fail('PDF_TEMPLATE_INVALID');
      if (widget.getFlags() & (1 | 2 | 32)) fail('PDF_TEMPLATE_UNSUPPORTED');
      const bg = widget.getAppearanceCharacteristics()?.getBackgroundColor(), border = widget.getBorderStyle()?.getWidth() ?? 0;
      if (!Number.isFinite(border) || border < 0 || border > 2 || !bg || !([1, 3].includes(bg.length) && bg.every(v => v === 1) || bg.length === 4 && bg.every(v => v === 0)) || widget.dict !== field.acroField.dict && widget.dict.has(key('DA'))) fail('PDF_TEMPLATE_UNSUPPORTED');
      widgetOwners.set(widget.dict, { field, widget });
    }
    descriptors.push(Object.freeze({ name: fieldName, type: 'text', required: field.isRequired(), maxLength: field.getMaxLength() ?? null, widgets: widgets.length }));
  }
  if (widgetOwners.size > PDF_TEMPLATE_LIMITS.widgets) fail('PDF_TEMPLATE_UNSUPPORTED');
  const seen = new Set();
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize(), crop = page.getCropBox();
    if (![width, height].every(v => Number.isFinite(v) && v > 0 && v <= 2000)) fail('PDF_TEMPLATE_UNSUPPORTED');
    if (![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) || crop.x < 0 || crop.y < 0 || crop.width <= 0 || crop.height <= 0 || crop.x + crop.width > width || crop.y + crop.height > height) fail('PDF_TEMPLATE_UNSUPPORTED');
    for (const annotation of page.node.Annots()?.asArray() ?? []) {
      const dict = doc.context.lookup(annotation), owner = widgetOwners.get(dict);
      if (!(dict instanceof PDFDict) || name(dict.get(key('Subtype'))) !== 'Widget' || !owner || seen.has(dict)) fail('PDF_TEMPLATE_INVALID');
      if (owner.widget.P() && owner.widget.P() !== page.ref) fail('PDF_TEMPLATE_INVALID');
      const rect = owner.widget.getRectangle();
      if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.x < crop.x || rect.y < crop.y || rect.width <= 0 || rect.height <= 0 || rect.x + rect.width > crop.x + crop.width || rect.y + rect.height > crop.y + crop.height) fail('PDF_TEMPLATE_UNSUPPORTED');
      seen.add(dict);
    }
  }
  if (seen.size !== widgetOwners.size) fail('PDF_TEMPLATE_INVALID');
  return { doc, form, fields, descriptors };
}
async function guarded(fn) { try { return await fn(); } catch (error) { if (error instanceof PdfTemplateFormError) throw error; fail('PDF_TEMPLATE_INVALID'); } }
function contextSnapshot(context) {
  const allowed = { agency: ['name'], client: ['name'], claim: ['number', 'lossDate', 'lossType', 'region'] };
  if (!context || Object.getPrototypeOf(context) !== Object.prototype) fail('PDF_TEMPLATE_INPUT');
  const result = {};
  for (const scope of Reflect.ownKeys(context)) {
    if (!Object.hasOwn(allowed, scope) || !Object.hasOwn(Object.getOwnPropertyDescriptor(context, scope), 'value')) fail('PDF_TEMPLATE_INPUT');
    const record = context[scope];
    if (!record || Object.getPrototypeOf(record) !== Object.prototype) fail('PDF_TEMPLATE_INPUT');
    result[scope] = {};
    for (const field of Reflect.ownKeys(record)) {
      if (!allowed[scope].includes(field) || !Object.hasOwn(Object.getOwnPropertyDescriptor(record, field), 'value') || typeof record[field] !== 'string' || record[field].length > PDF_TEMPLATE_LIMITS.valueLength) fail('PDF_TEMPLATE_INPUT');
      result[scope][field] = record[field];
    }
  }
  return result;
}
export function preparePdfTemplateFormInput(input, fill = false) {
  const prepared = sourceInput(input, fill ? ['bytes', 'source', 'mappings', 'context'] : ['bytes', 'source']);
  if (!fill) return prepared;
  if (!Array.isArray(input.mappings) || !input.mappings.length || [...input.mappings].some(m => !closed(m, ['pdfField', 'sourceField']) || typeof m.pdfField !== 'string' || typeof m.sourceField !== 'string')) fail('PDF_TEMPLATE_MAPPING');
  let mappings;
  try { mappings = validateDocumentFieldMappings(input.mappings); } catch { fail('PDF_TEMPLATE_MAPPING'); }
  return { ...prepared, mappings, context: contextSnapshot(input.context) };
}
export async function inspectPdfTemplateForm(input) {
  return guarded(async () => {
    const { bytes, source } = preparePdfTemplateFormInput(input), { doc, descriptors } = await loadSource(bytes);
    return Object.freeze({ profile: PDF_TEMPLATE_FORM_PROFILE, source, pages: doc.getPageCount(), fields: Object.freeze(descriptors) });
  });
}
export async function fillPdfTemplateForm(input) {
  return guarded(async () => {
    const { bytes, source, mappings, context } = preparePdfTemplateFormInput(input, true);
    const resolved = resolveDocumentFieldMappings(mappings, context).map(m => ({ ...m }));
    if (resolved.some(m => !m.value.trim() || m.value.length > PDF_TEMPLATE_LIMITS.valueLength || /[\u0000-\u001f\u007f]/.test(m.value))) fail('PDF_TEMPLATE_VALUE');
    const { doc, form, fields } = await loadSource(bytes), byName = new Map(fields.map(f => [f.getName(), f]));
    if (mappings.some(m => !byName.has(m.pdfField)) || fields.some(f => f.isRequired() && !mappings.some(m => m.pdfField === f.getName()))) fail('PDF_TEMPLATE_MAPPING');
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const { pdfField, value } of resolved) {
      const field = byName.get(pdfField);
      let width;
      try { width = font.widthOfTextAtSize(value, 12); } catch { fail('PDF_TEMPLATE_VALUE'); }
      if (field.getMaxLength() !== undefined && value.length > field.getMaxLength()) fail('PDF_TEMPLATE_VALUE');
      if (field.acroField.getWidgets().some(w => { const r = w.getRectangle(); return ![r.x, r.y, r.width, r.height].every(Number.isFinite) || r.width < width + 8 || r.height < font.heightAtSize(12) + 8 || (w.getAppearanceCharacteristics()?.getRotation() ?? 0) !== 0; })) fail('PDF_TEMPLATE_VALUE');
      field.acroField.setDefaultAppearance('/' + font.name + ' 12 Tf 0 g');
      field.setText(value);
    }
    form.updateFieldAppearances(font);
    const output = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
    if (output.length > PDF_TEMPLATE_LIMITS.outputBytes) fail('PDF_TEMPLATE_LIMIT');
    return { profile: PDF_TEMPLATE_FORM_PROFILE, source, bytes: output, sha256: hash(output), pages: doc.getPageCount(), mappedFields: mappings.map(m => ({ ...m })) };
  });
}
