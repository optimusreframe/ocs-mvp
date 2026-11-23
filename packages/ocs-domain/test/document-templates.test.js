import assert from 'node:assert/strict';
import test from 'node:test';
import { DOCUMENT_TEMPLATE_PREVIEW_CONTEXT, renderDocumentTemplate, renderDocumentTemplatePdf, resolveDocumentFieldMappings, validateDocumentFieldMappings, validateDocumentTemplate } from '../src/index.js';

const template = {
  name: 'Letter of representation',
  documentType: 'letter_of_representation',
  content: 'To {{client.name}}\nClaim {{claim.number}} · {{claim.lossDate}}\n{{agency.name}}',
};

test('document template validates a bounded plain-text draft and extracts supported placeholders', () => {
  assert.deepEqual(validateDocumentTemplate(template), {
    ...template,
    placeholders: ['client.name', 'claim.number', 'claim.lossDate', 'agency.name'],
  });
});

test('document template rejects unknown, incomplete, and oversized placeholders/content', () => {
  for (const invalid of [
    { ...template, content: 'Hello {{client.ssn}}' },
    { ...template, content: 'Servicer {{mortgage.lenderName}}' },
    { ...template, content: 'Hello {{client.name' },
    { ...template, content: 'Hello }}' },
    { ...template, content: 'x'.repeat(20001) },
    { ...template, documentType: 'Letter of Representation' },
  ]) assert.throws(() => validateDocumentTemplate(invalid), { code: 'VALIDATION_ERROR' });
});

test('document template validation errors do not echo submitted placeholder or field values', () => {
  const canary = 'SENSITIVE-CANARY-91827';
  assert.throws(
    () => validateDocumentTemplate({ ...template, content: `Hello {{${canary}}}` }),
    (error) => error.code === 'VALIDATION_ERROR' && !error.message.includes(canary),
  );
  assert.throws(
    () => validateDocumentFieldMappings([{ pdfField: canary, sourceField: 'client.privateField' }]),
    (error) => error.code === 'VALIDATION_ERROR' && !error.message.includes(canary) && !error.message.includes('privateField'),
  );
  assert.throws(
    () => validateDocumentFieldMappings([{ pdfField: 'Insured', sourceField: 'client.name' }, { pdfField: `insured-${canary}`, sourceField: 'claim.number' }, { pdfField: canary, sourceField: 'claim.number' }, { pdfField: 'INSURED', sourceField: 'claim.number' }]),
    (error) => error.code === 'VALIDATION_ERROR' && !error.message.includes(canary) && !error.message.includes('INSURED'),
  );
});

test('document template preview substitutes only explicit values and reports missing values', () => {
  const preview = renderDocumentTemplate(template, DOCUMENT_TEMPLATE_PREVIEW_CONTEXT);
  assert.match(preview.content, /Jordan Rivera · DEMO/);
  assert.match(preview.content, /OCS-DEMO-1042/);
  assert.deepEqual(preview.missingValues, []);
  const sparse = renderDocumentTemplate(template, { client: { name: '<Synthetic>' } });
  assert.equal(sparse.content, 'To <Synthetic>\nClaim  · \n');
  assert.deepEqual(sparse.missingValues, ['claim.number', 'claim.lossDate', 'agency.name']);
});

test('document field mappings are bounded, unique, allowlisted, and resolve only explicit context values', () => {
  const mappings = [{ pdfField: 'insured_name', sourceField: 'client.name' }, { pdfField: 'claim_number', sourceField: 'claim.number' }];
  assert.deepEqual(validateDocumentFieldMappings(mappings), mappings);
  assert.deepEqual(resolveDocumentFieldMappings(mappings, DOCUMENT_TEMPLATE_PREVIEW_CONTEXT), [
    { ...mappings[0], value: 'Jordan Rivera · DEMO' },
    { ...mappings[1], value: 'OCS-DEMO-1042' },
  ]);
  for (const invalid of [
    [{ pdfField: 'insured_name', sourceField: 'client.socialSecurityNumber' }],
    [{ pdfField: 'servicer', sourceField: 'mortgage.lenderName' }],
    [{ pdfField: 'insured_name', sourceField: 'client.name' }, { pdfField: 'INSURED_NAME', sourceField: 'claim.number' }],
    [{ pdfField: '', sourceField: 'client.name' }],
    Array.from({ length: 101 }, (_, index) => ({ pdfField: `field_${index}`, sourceField: 'client.name' })),
  ]) assert.throws(() => validateDocumentFieldMappings(invalid), { code: 'VALIDATION_ERROR' });
});

test('synthetic PDF renderer creates valid multipage PDF bytes and keeps template content out of PDF instructions', () => {
  const templateText = `Client: {{client.name}}\n${Array.from({ length: 110 }, (_, index) => `Synthetic paragraph ${index + 1}`).join('\n')}`;
  const generated = renderDocumentTemplatePdf({ ...template, content: `${templateText}\nMissing {{claim.number}}` }, { client: { name: 'Fiction) Tj\n/JavaScript <script> DEMO' } });
  const pdf = new TextDecoder().decode(generated.bytes);
  assert.ok(pdf.startsWith('%PDF-1.4\n%OCS-DEMO'));
  assert.equal(generated.pages, 3);
  assert.match(pdf, /\/Count 3/);
  assert.match(pdf, /\/WinAnsiEncoding/);
  assert.ok(pdf.includes('4F4353'), 'the synthetic marker is present as WinAnsi hex text');
  assert.doesNotMatch(pdf, /\/JavaScript|<script>/);
  assert.match(pdf, /startxref\n\d+\n%%EOF/);
  assert.deepEqual(generated.missingValues, ['claim.number']);
  const xrefOffset = Number(pdf.match(/startxref\n(\d+)/)?.[1]);
  assert.equal(pdf.slice(xrefOffset, xrefOffset + 4), 'xref');
});
