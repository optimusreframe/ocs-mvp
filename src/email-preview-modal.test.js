import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticEmailAttachmentPdf, downloadSyntheticEmailAttachment } from './synthetic-email-attachment.js';

const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const emailWorkspace = readFileSync(new URL('./email-workspace-view.js', import.meta.url), 'utf8');

test('email preview hides association save action and exposes a close action', () => {
  const branch = source.match(/if \(screenId === 'email' && \(button\.matches\('\[data-email-attachment-preview\]'\) \|\| \/\^preview\$\/i\.test\(label\)\)\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(branch, 'email preview action branch exists');
  assert.match(branch, /setModalPrimaryActionVisible\(false\)/);
  assert.match(branch, /closeButton\.textContent='Cerrar'/);
});

test('email attachment preview is distinct and offers an explicitly synthetic local sample download', () => {
  assert.match(source, /button\.matches\('\[data-email-attachment-preview\]'\)/);
  assert.match(emailWorkspace, /preview\.dataset\.emailAttachmentPreview=''/);
  assert.match(source, /download\.dataset\.emailAttachmentDownload\s*=\s*''/);
  assert.match(source, /No se recibió ningún archivo de Gmail/);
  assert.doesNotMatch(source, /import\s*\{\s*downloadSyntheticEmailAttachment\s*\}\s*from\s*['"]\.\/synthetic-email-attachment\.js['"]/);
  assert.match(source, /download\.addEventListener\('click',async\(\)=>[\s\S]*?import\('\.\/synthetic-email-attachment\.js'\)/);
  assert.match(source, /Loading the local PDF generator/);
  assert.match(source, /No se pudo cargar el generador PDF local/);
  assert.match(source, /const isCurrentDialog=\(\)=>download\.isConnected[\s\S]*?if\(isCurrentDialog\(\)\)\{download\.disabled=false/);
});

test('synthetic attachment PDF is generated in memory and contains no inbox content', () => {
  const pdf = createSyntheticEmailAttachmentPdf('es');
  assert.match(pdf, /^%PDF-1\.4/);
  assert.match(pdf, /ADJUNTO SINTETICO OCS DEMO/);
  assert.match(pdf, /No se recibio archivo de Gmail/);
  assert.match(pdf, /startxref\n\d+\n%%EOF/);
  assert.doesNotMatch(pdf, /Maria Gonzalez|CLM-8842015|example\.invalid/);
});

test('sample download uses a local object URL, generic filename and revokes the URL', async () => {
  let link;
  let revoked = '';
  const document = {
    createElement: () => ({ click() { this.clicked = true; }, remove() { this.removed = true; } }),
    body: { append(value) { link = value; } },
  };
  const URLImpl = {
    createObjectURL(blob) { assert.equal(blob.type, 'application/pdf'); return 'blob:ocs-demo-sample'; },
    revokeObjectURL(value) { revoked = value; },
  };
  assert.equal(downloadSyntheticEmailAttachment({ document, URLImpl, BlobImpl: Blob, language: 'en' }), true);
  assert.equal(link.download, 'ocs-demo-synthetic-attachment.pdf');
  assert.equal(link.href, 'blob:ocs-demo-sample');
  assert.equal(link.clicked, true);
  assert.equal(link.removed, true);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(revoked, 'blob:ocs-demo-sample');
});
