import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { inspectPdfTemplateForm, fillPdfTemplateForm } from '../documents/pdf-template-form.js';
import { syntheticPdfForm, syntheticMappings, syntheticContext } from './pdf-template-form-fixture.js';
import { runPdfTemplateFormOperation } from '../documents/pdf-template-form-isolated.js';

const code = expected => error => error.code === expected && error.message === expected;
const fill = f => fillPdfTemplateForm({ ...f, mappings: syntheticMappings(), context: syntheticContext() });
async function changed(mutator) {
  const f = await syntheticPdfForm(), doc = await PDFDocument.load(f.bytes);
  await mutator(doc);
  const bytes = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  return { bytes, source: { ...f.source, sha256: createHash('sha256').update(bytes).digest('hex') } };
}

test('source PDF fields are filled on their original pages with canonical values and appearances', async () => {
  const { bytes, source } = await syntheticPdfForm(), original = createHash('sha256').update(bytes).digest('hex');
  const inspected = await inspectPdfTemplateForm({ bytes, source });
  assert.equal(inspected.pages, 2);
  assert.deepEqual(inspected.fields.map(f => f.name).sort(), ['Claim Number', 'Client Name', 'Loss Region']);
  const result = await fillPdfTemplateForm({ bytes, source, mappings: syntheticMappings(), context: syntheticContext() });
  assert.deepEqual(result.source, source);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), original);
  const doc = await PDFDocument.load(result.bytes), form = doc.getForm();
  assert.equal(doc.getPageCount(), 2);
  for (const [name, value] of [['Client Name', 'María López - SYNTHETIC'], ['Claim Number', 'OCS-SYNTH-2115'], ['Loss Region', 'FL']]) {
    const field = form.getTextField(name);
    assert.equal(field.getText(), value);
    assert.equal(field.acroField.getWidgets().length, 1);
    assert(field.acroField.getWidgets()[0].getAppearances().normal.getContents().length > 0);
  }
  assert.equal(result.sha256, createHash('sha256').update(result.bytes).digest('hex'));
});

test('mappings must name existing unique fields and cover required fields', async () => {
  const f = await syntheticPdfForm();
  for (const mappings of [syntheticMappings().slice(1), [...syntheticMappings(), { pdfField: 'Missing Field', sourceField: 'claim.number' }], [...syntheticMappings(), { pdfField: 'client name', sourceField: 'claim.number' }], [{ pdfField: 'Client Name', sourceField: 'client.email' }], new Array(1)]) {
    await assert.rejects(fillPdfTemplateForm({ ...f, mappings, context: syntheticContext() }), code('PDF_TEMPLATE_MAPPING'));
  }
});

test('changed source bytes and invalid references fail before adopting fields or output', async () => {
  const f = await syntheticPdfForm();
  await assert.rejects(fill({ ...f, source: { ...f.source, sha256: '0'.repeat(64) } }), code('PDF_TEMPLATE_SOURCE_CHANGED'));
  for (const source of [{ ...f.source, version: 0 }, { ...f.source, content: 'private' }, { ...f.source, id: 'bad' }]) await assert.rejects(fill({ ...f, source }), code('PDF_TEMPLATE_INPUT'));
  const corrupt = Uint8Array.from(f.bytes); corrupt[12] ^= 1;
  await assert.rejects(inspectPdfTemplateForm({ ...f, bytes: corrupt }), code('PDF_TEMPLATE_SOURCE_CHANGED'));
  await assert.rejects(inspectPdfTemplateForm({ bytes: new Uint8Array(2097153), source: f.source }), code('PDF_TEMPLATE_INPUT'));
});

test('unavailable, unsupported or clipping values never become silently substituted glyphs', async () => {
  const f = await syntheticPdfForm();
  for (const value of ['', '名字', 'X'.repeat(100), 'hidden\nvalue']) await assert.rejects(fillPdfTemplateForm({ ...f, mappings: syntheticMappings(), context: { ...syntheticContext(), client: { name: value } } }), code('PDF_TEMPLATE_VALUE'));
  const short = await changed(doc => doc.getForm().getTextField('Client Name').setMaxLength(4));
  await assert.rejects(fill(short), code('PDF_TEMPLATE_VALUE'));
  await assert.rejects(fillPdfTemplateForm({ ...f, mappings: syntheticMappings(), context: { ...syntheticContext(), client: { name: 'Synthetic', email: 'private@example.invalid' } } }), code('PDF_TEMPLATE_INPUT'));
});

test('active content in indirect or direct dictionaries, XFA and signature fields are rejected', async () => {
  for (const mutate of [
    doc => doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj({ S: 'JavaScript', JS: PDFString.of('synthetic inert fixture') })),
    doc => doc.catalog.set(PDFName.of('Names'), doc.context.obj({ JavaScript: doc.context.obj({}) })),
    doc => doc.getForm().acroForm.dict.set(PDFName.of('XFA'), PDFString.of('synthetic')),
    doc => doc.catalog.set(PDFName.of('AF'), doc.context.obj([])),
    doc => doc.getForm().getTextField('Client Name').acroField.dict.set(PDFName.of('FT'), PDFName.of('Sig')),
  ]) await assert.rejects(fill(await changed(mutate)), code('PDF_TEMPLATE_UNSUPPORTED'));
});

test('ambiguous canonical trees, orphan widgets and stale widget values cannot pass a visual-only proof', async () => {
  for (const mutate of [
    doc => doc.getForm().acroForm.dict.set(PDFName.of('Fields'), doc.context.obj([])),
    doc => doc.getForm().acroForm.Fields().push(doc.getForm().getFields()[0].ref),
    doc => doc.getForm().getTextField('Client Name').acroField.getWidgets()[0].dict.set(PDFName.of('V'), PDFString.of('stale synthetic value')),
    doc => doc.getForm().getTextField('Client Name').acroField.getWidgets()[0].dict.set(PDFName.of('Parent'), doc.getForm().getTextField('Claim Number').ref),
    doc => doc.getPages()[0].node.set(PDFName.of('Annots'), doc.context.obj([])),
  ]) await assert.rejects(fill(await changed(mutate)), e => ['PDF_TEMPLATE_INVALID', 'PDF_TEMPLATE_UNSUPPORTED'].includes(e.code));
});

test('unsupported form profiles and resource bounds are explicit', async () => {
  for (const mutate of [
    doc => doc.getForm().getTextField('Client Name').enableMultiline(),
    doc => doc.getForm().getTextField('Client Name').enableReadOnly(),
    doc => doc.getForm().getTextField('Client Name').setText('already populated synthetic source'),
    doc => doc.getForm().getTextField('Client Name').acroField.getWidgets()[0].setFlags(2),
    doc => { for (let n = 0; n < 19; n++) doc.addPage([612, 792]); },
  ]) await assert.rejects(fill(await changed(mutate)), code('PDF_TEMPLATE_UNSUPPORTED'));
});

test('a text field with two page widgets keeps one canonical value and both appearances', async () => {
  const f = await changed(doc => doc.getForm().getTextField('Client Name').addToPage(doc.getPages()[1], { x: 54, y: 450, width: 480, height: 30 }));
  const result = await fill(f), doc = await PDFDocument.load(result.bytes), field = doc.getForm().getTextField('Client Name');
  assert.equal(field.getText(), syntheticContext().client.name);
  assert.equal(field.acroField.getWidgets().length, 2);
  for (const widget of field.acroField.getWidgets()) assert(widget.getAppearances().normal.getContents().length > 0);
});

test('isolated worker returns a filled source PDF, enforces deadlines and releases capacity', async () => {
  const f = await syntheticPdfForm(), input = { ...f, mappings: syntheticMappings(), context: syntheticContext() };
  await assert.rejects(runPdfTemplateFormOperation('fill', input, { timeoutMs: 1 }), code('PDF_TEMPLATE_TIMEOUT'));
  const result = await runPdfTemplateFormOperation('fill', input);
  assert.equal((await PDFDocument.load(result.bytes)).getForm().getTextField('Claim Number').getText(), 'OCS-SYNTH-2115');
  assert.equal(f.bytes.byteLength > 0, true);
  const controller = new AbortController(), pending = runPdfTemplateFormOperation('inspect', f, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, code('PDF_TEMPLATE_ABORTED'));
  assert.equal((await runPdfTemplateFormOperation('inspect', f)).fields.length, 3);
});

test('isolated worker rejects concurrent saturation and invalid options without leaking capacity', async () => {
  const f = await syntheticPdfForm();
  const one = runPdfTemplateFormOperation('inspect', f), two = runPdfTemplateFormOperation('inspect', f);
  await assert.rejects(runPdfTemplateFormOperation('inspect', f), code('PDF_TEMPLATE_BUSY'));
  await Promise.all([one, two]);
  await assert.rejects(runPdfTemplateFormOperation('inspect', f, { signal: {} }), code('PDF_TEMPLATE_INPUT'));
  assert.equal((await runPdfTemplateFormOperation('inspect', f)).pages, 2);
});

test('unsupported checkbox, malformed body and encryption marker are rejected without echoing PDF details', async () => {
  const checkbox = await changed(doc => doc.getForm().createCheckBox('Synthetic checkbox').addToPage(doc.getPages()[0], { x: 54, y: 300, width: 20, height: 20 }));
  await assert.rejects(fill(checkbox), code('PDF_TEMPLATE_UNSUPPORTED'));
  const encrypted = await changed(doc => { doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard', V: 1 })); });
  await assert.rejects(fill(encrypted), code('PDF_TEMPLATE_INVALID'));
  const f = await syntheticPdfForm(), bytes = new TextEncoder().encode('%PDF-1.7\nSYNTHETIC BROKEN BODY');
  await assert.rejects(runPdfTemplateFormOperation('inspect', { bytes, source: { ...f.source, sha256: createHash('sha256').update(bytes).digest('hex') } }), code('PDF_TEMPLATE_INVALID'));
});

test('optional unmapped text stays blank while page content and widget rectangles stay source-bound', async () => {
  const f = await changed(doc => doc.getForm().createTextField('Optional Internal').addToPage(doc.getPages()[1], { x: 54, y: 400, width: 480, height: 30 }));
  const result = await fill(f), before = await PDFDocument.load(f.bytes), after = await PDFDocument.load(result.bytes);
  assert.equal(after.getForm().getTextField('Optional Internal').getText() ?? '', '');
  assert.equal(after.getForm().getFields().length, 4);
  for (const [i, page] of before.getPages().entries()) {
    const bytesFor = (doc, p) => p.node.Contents().asArray().map(ref => Buffer.from(doc.context.lookup(ref).getContents()).toString('base64'));
    assert.deepEqual(bytesFor(before, page), bytesFor(after, after.getPages()[i]));
    assert.deepEqual(page.getSize(), after.getPages()[i].getSize());
  }
  for (const field of before.getForm().getFields()) assert.deepEqual(field.acroField.getWidgets().map(w => w.getRectangle()), after.getForm().getField(field.getName()).acroField.getWidgets().map(w => w.getRectangle()));
});

test('cropped widgets, overriding widget fonts and excessive borders cannot produce clipped values', async () => {
  for (const mutate of [
    doc => doc.getPages()[0].setCropBox(0, 0, 612, 500),
    doc => doc.getForm().getTextField('Client Name').acroField.getWidgets()[0].dict.set(PDFName.of('DA'), PDFString.of('/Helvetica 36 Tf 0 g')),
    doc => doc.getForm().getTextField('Client Name').acroField.getWidgets()[0].getOrCreateBorderStyle().setWidth(20),
  ]) await assert.rejects(fill(await changed(mutate)), code('PDF_TEMPLATE_UNSUPPORTED'));
});
