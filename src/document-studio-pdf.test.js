import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMappedDocumentDemoPdf } from './document-studio-pdf.js';

test('mapped Document Studio output is a synthetic downloadable PDF with current mapped fields', () => {
  const artifact = renderMappedDocumentDemoPdf({
    template: 'Letter of Representation · demo',
    claimId: 'OCS-26-01482',
    fields: [
      { pdfField: 'insured_name', value: 'Maria Gonzalez · DEMO' },
      { pdfField: 'claim_no', value: 'OCS-26-01482' },
      { pdfField: 'literal', value: '{{client.name}}' },
    ],
  });
  const pdf = Buffer.from(artifact.bytes).toString('latin1');
  assert.match(pdf, /^%PDF-1\.4\n%OCS-DEMO/);
  assert.equal(artifact.pages, 1);
  assert.match(artifact.filename, /^ocs-letter-of-representation-demo-ocs-26-01482-demo\.pdf$/);
  assert.ok(!pdf.includes('Maria Gonzalez'), 'field data is encoded as inert text, not PDF syntax');
  assert.ok(pdf.includes(`<${Buffer.from('literal: {client.name}', 'ascii').toString('hex').toUpperCase()}> Tj`), 'placeholder-like values remain literal and are not substituted');
  assert.ok(pdf.includes('OCS-DEMO'));
});

test('mapped Document Studio PDF rejects ambiguous or unsafe mappings', () => {
  const base = { template: 'Demo', claimId: 'OCS-DEMO-1', fields: [{ pdfField: 'insured', value: 'Synthetic' }] };
  assert.throws(() => renderMappedDocumentDemoPdf({ ...base, fields: [...base.fields, { pdfField: 'INSURED', value: 'Second' }] }), /nombre único/);
  assert.throws(() => renderMappedDocumentDemoPdf({ ...base, fields: [{ pdfField: '', value: 'Synthetic' }] }), /nombres y valores válidos/);
  assert.throws(() => renderMappedDocumentDemoPdf({ ...base, fields: Array(101).fill(base.fields[0]) }), /entre 1 y 100/);
});

test('Document Studio local PDF disclaimer and shell labels follow interface language', () => {
  const common = { template: 'Demo template', claimId: 'OCS-DEMO-1', fields: [{ pdfField: 'claim_number', value: 'OCS-DEMO-1' }] };
  const englishPdf = Buffer.from(renderMappedDocumentDemoPdf({ ...common, language: 'en' }).bytes).toString('latin1');
  const spanishPdf = Buffer.from(renderMappedDocumentDemoPdf({ ...common, language: 'es' }).bytes).toString('latin1');
  const toPdfText = (value) => `<${Buffer.from(value, 'ascii').toString('hex').toUpperCase()}> Tj`;
  assert.ok(englishPdf.includes(toPdfText('Template: Demo template')));
  assert.ok(englishPdf.includes(toPdfText('Synthetic OCS DEMO document. This is not a legal document or a file ready for signature.')));
  assert.ok(spanishPdf.includes(toPdfText('Plantilla: Demo template')));
  assert.ok(spanishPdf.includes(toPdfText('Claim: OCS-DEMO-1')));
  assert.ok(spanishPdf.includes(toPdfText('Documento sintético OCS DEMO. No es un documento legal ni un archivo listo para firmar.')));
  assert.ok(englishPdf.includes(toPdfText('claim_number: OCS-DEMO-1')));
  assert.ok(spanishPdf.includes(toPdfText('claim_number: OCS-DEMO-1')));
});
