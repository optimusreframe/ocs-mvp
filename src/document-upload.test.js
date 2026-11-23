import { test } from 'node:test';
import assert from 'node:assert/strict';
import { documentUploadTypeMismatch, hasSelectedDocumentFile } from './document-upload.js';

test('empty browser file placeholder is treated as metadata-only, not an attachment', () => {
  const emptyPlaceholder = { name: '', size: 0, type: 'application/pdf' };
  assert.equal(hasSelectedDocumentFile(emptyPlaceholder), false);
  assert.equal(documentUploadTypeMismatch(emptyPlaceholder, 'image/jpeg'), false);
});

test('selected file validates the declared media type', () => {
  const selected = { name: 'synthetic-estimate.pdf', size: 128, type: 'application/pdf' };
  assert.equal(hasSelectedDocumentFile(selected), true);
  assert.equal(documentUploadTypeMismatch(selected, 'application/pdf'), false);
  assert.equal(documentUploadTypeMismatch(selected, 'image/jpeg'), true);
});
