const MAX_FILES = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);

export function validatePortalPhotoFiles(files) {
  const selected = Array.from(files || []);
  if (!selected.length) return 'Selecciona al menos una imagen.';
  if (selected.length > MAX_FILES) return `El máximo para esta vista demo es ${MAX_FILES} imágenes.`;
  if (selected.some((file) => !ALLOWED_IMAGE_TYPES.has(String(file.type || '').trim().toLowerCase()))) {
    return 'Selecciona únicamente imágenes JPEG o PNG.';
  }
  if (selected.some((file) => !Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_FILE_BYTES)) {
    return 'Cada imagen debe tener un tamaño mayor a 0 y máximo de 10 MB.';
  }
  return '';
}

export function createPortalPhotoMetadata(files, claimId, idFactory, timestamp) {
  const selected = Array.from(files || []);
  const documents = selected.map((_, index) => ({
    id: idFactory('DOC'),
    title: `Foto ${index + 1} · revisión pendiente`,
    fileName: `portal-photo-${index + 1}-demo`,
    relatedClaim: claimId,
    visibility: 'Requiere aprobación',
    status: 'Pendiente de revisión · demo',
    classification: 'internal',
    metadataOnly: true,
    origin: 'customer_portal',
    createdAt: timestamp,
    updatedAt: timestamp,
  }));
  const event = {
    id: idFactory('PORTAL'),
    title: `${selected.length} foto(s) recibida(s) · demo`,
    type: 'Carga de fotos',
    relatedClaim: claimId,
    status: 'Pendiente de revisión · demo',
    origin: 'customer_portal',
    fileCount: selected.length,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  return { documents, event };
}

export function reviewPortalPhotoMetadata(document, timestamp) {
  if (!document || document.origin !== 'customer_portal' || document.metadataOnly !== true) return null;
  return {
    ...document,
    title: String(document.title || 'Foto de portal · demo').replace('revisión pendiente', 'revisada · metadatos'),
    visibility: 'Interno',
    classification: 'internal',
    status: 'Revisado · metadatos únicamente',
    updatedAt: timestamp,
  };
}
