import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortalPhotoMetadata, reviewPortalPhotoMetadata, validatePortalPhotoFiles } from './portal-photo-upload.js';

const image = (name, size = 1024, type = 'image/jpeg') => ({ name, size, type });

test('portal photo selection validates count, type, and size before local review', () => {
  assert.match(validatePortalPhotoFiles([]), /al menos una imagen/);
  assert.match(validatePortalPhotoFiles(Array.from({ length: 11 }, () => image('photo.jpg'))), /máximo/);
  assert.match(validatePortalPhotoFiles([image('document.pdf', 100, 'application/pdf')]), /imágenes JPEG o PNG/);
  assert.match(validatePortalPhotoFiles([image('vector.svg', 100, 'image/svg+xml')]), /imágenes JPEG o PNG/);
  assert.match(validatePortalPhotoFiles([image('animation.gif', 100, 'image/gif')]), /imágenes JPEG o PNG/);
  assert.match(validatePortalPhotoFiles([image('empty.jpg', 0)]), /mayor a 0/);
  assert.match(validatePortalPhotoFiles([image('large.jpg', 10 * 1024 * 1024 + 1)]), /máximo de 10 MB/);
  assert.equal(validatePortalPhotoFiles([image('kitchen.jpg')]), '');
});

test('photo receipt persists generic pending metadata only, never filenames or binary content', () => {
  let id = 0;
  const result = createPortalPhotoMetadata(
    [image('real-customer-kitchen.jpg'), image('claim-identity.png', 2000, 'image/png')],
    'OCS-26-01482',
    (prefix) => `${prefix}-${++id}`,
    '2026-10-23T12:00:00.000Z',
  );
  assert.equal(result.documents.length, 2);
  assert.equal(result.event.fileCount, 2);
  assert.equal(result.documents[0].relatedClaim, 'OCS-26-01482');
  assert.equal(result.documents[0].status, 'Pendiente de revisión · demo');
  assert.equal(result.documents[0].visibility, 'Requiere aprobación');
  assert.equal(result.documents[0].classification, 'internal');
  assert.equal(result.documents[0].metadataOnly, true);
  assert.equal(result.documents[0].fileName, 'portal-photo-1-demo');
  for (const record of [...result.documents, result.event]) {
    assert.equal(Object.hasOwn(record, 'name'), false);
    assert.equal(Object.hasOwn(record, 'bytes'), false);
    assert.equal(Object.hasOwn(record, 'dataUrl'), false);
    assert.equal(JSON.stringify(record).includes('real-customer-kitchen.jpg'), false);
  }
});

test('portal photo metadata review keeps the record internal and never treats it as a stored file', () => {
  const [photo] = createPortalPhotoMetadata([image('private.jpg')], 'OCS-DEMO-1', (prefix) => `${prefix}-1`, '2026-10-23T12:00:00.000Z').documents;
  const reviewed = reviewPortalPhotoMetadata(photo, '2026-10-24T12:00:00.000Z');
  assert.equal(reviewed.status, 'Revisado · metadatos únicamente');
  assert.equal(reviewed.visibility, 'Interno');
  assert.equal(reviewed.classification, 'internal');
  assert.equal(reviewed.metadataOnly, true);
  assert.equal(reviewed.updatedAt, '2026-10-24T12:00:00.000Z');
  assert.equal(reviewPortalPhotoMetadata({ ...photo, metadataOnly: false }, 'now'), null);
});
