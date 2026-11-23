const ALLOWED_DEMO_MEDIA_TYPES = new Set(['application/pdf','image/jpeg','image/png']);
const ALLOWED_DEMO_EXTENSIONS = new Set(['.pdf','.jpg','.jpeg','.png']);
const MEDIA_TYPE_EXTENSIONS = Object.freeze({
  'application/pdf': Object.freeze(['.pdf']),
  'image/jpeg': Object.freeze(['.jpg','.jpeg']),
  'image/png': Object.freeze(['.png']),
});
export const INCOMING_ATTACHMENT_CATEGORIES = Object.freeze({
  policy_documents: Object.freeze({ label: 'Pólizas y documentos de cobertura', defaultExtensions: Object.freeze(['.pdf']) }),
  estimates: Object.freeze({ label: 'Estimados', defaultExtensions: Object.freeze(['.pdf']) }),
  photos: Object.freeze({ label: 'Fotografías', defaultExtensions: Object.freeze(['.jpg','.jpeg','.png']) }),
  invoices: Object.freeze({ label: 'Facturas', defaultExtensions: Object.freeze(['.pdf','.jpg','.jpeg']) }),
  correspondence: Object.freeze({ label: 'Correspondencia', defaultExtensions: Object.freeze(['.pdf']) }),
  other: Object.freeze({ label: 'Otros', defaultExtensions: Object.freeze(['.pdf']) }),
});

export function defaultCategoryExtensions(allowedExtensions=['.pdf','.jpg','.jpeg','.png']) {
  return Object.fromEntries(Object.entries(INCOMING_ATTACHMENT_CATEGORIES).map(([key,category])=>[
    key,category.defaultExtensions.filter(extension=>allowedExtensions.includes(extension)),
  ]));
}

export function extensionsForMediaTypes(mediaTypes) {
  if (!Array.isArray(mediaTypes)) return [];
  return [...new Set(mediaTypes.flatMap((mediaType) => MEDIA_TYPE_EXTENSIONS[mediaType] || []))];
}

export function evaluateIncomingAttachment(policy, attachment) {
  if (!policy || typeof policy !== 'object') throw new TypeError('An attachment policy is required.');
  if (!attachment || typeof attachment !== 'object' || !Number.isInteger(attachment.sizeBytes) || attachment.sizeBytes < 0) {
    throw new TypeError('Synthetic attachment size must be a nonnegative integer.');
  }
  const allowed = Array.isArray(policy.allowedMediaTypes)
    ? policy.allowedMediaTypes.filter((type) => ALLOWED_DEMO_MEDIA_TYPES.has(type))
    : [];
  const extensions = Array.isArray(policy.allowedExtensions)
    ? policy.allowedExtensions.filter((extension) => ALLOWED_DEMO_EXTENSIONS.has(extension))
    : [];
  if (policy.enabled !== true) return { accepted: false, reason: 'disabled' };
  if (!allowed.includes(attachment.mediaType)) return { accepted: false, reason: 'media_type' };
  if (typeof attachment.fileName !== 'string' || !attachment.fileName.trim() || attachment.fileName.length > 255 || attachment.fileName.includes('/') || attachment.fileName.includes('\\')) {
    return { accepted: false, reason: 'file_name' };
  }
  const basename = attachment.fileName.trim();
  const dot = basename.lastIndexOf('.');
  const extension = dot > 0 ? basename.slice(dot).toLowerCase() : '';
  const categoryExtensions=policy.categoryExtensions?.[attachment.category];
  if (!Object.hasOwn(INCOMING_ATTACHMENT_CATEGORIES,attachment.category)||!Array.isArray(categoryExtensions)) {
    return { accepted: false, reason: 'category' };
  }
  if (!extensions.includes(extension) || !categoryExtensions.includes(extension) || !extensionsForMediaTypes([attachment.mediaType]).includes(extension)) {
    return { accepted: false, reason: 'extension' };
  }
  if (!Number.isInteger(policy.maxAttachmentBytes) || attachment.sizeBytes > policy.maxAttachmentBytes) {
    return { accepted: false, reason: 'size' };
  }
  return { accepted: true, reason: 'accepted' };
}
