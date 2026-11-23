import { normalizeBrandColor } from './brand-color.js';

const AGENCY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function rootThemeCss(color) {
  const safe = normalizeBrandColor(color);
  return `:root{--violet:${safe};--violet2:${safe}1a;--violet3:${safe}33}`;
}

function stylesheet(documentRef, id) {
  let link = documentRef.getElementById(id);
  if (!link) {
    link = documentRef.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    documentRef.head.append(link);
  }
  return link;
}

function revokePreviousBlob(link, urlApi) {
  const previous = link.dataset?.objectUrl;
  if (previous && previous.startsWith('blob:')) urlApi.revokeObjectURL(previous);
  if (link.dataset) delete link.dataset.objectUrl;
}

function setBlobCss(documentRef, id, cssText, { urlApi = globalThis.URL, BlobClass = globalThis.Blob } = {}) {
  if (!documentRef?.head || !urlApi?.createObjectURL || !BlobClass) return null;
  const link = stylesheet(documentRef, id);
  if (link.dataset?.cssText === cssText && link.href?.startsWith('blob:')) return link.href;
  const oldUrl = link.dataset?.objectUrl;
  const newUrl = urlApi.createObjectURL(new BlobClass([cssText], { type: 'text/css' }));
  link.href = newUrl;
  if (link.dataset) {
    link.dataset.cssText = cssText;
    link.dataset.objectUrl = newUrl;
  }
  if (oldUrl && oldUrl.startsWith('blob:')) urlApi.revokeObjectURL(oldUrl);
  return newUrl;
}

export function applyDemoAgencyTheme(color, options = {}) {
  return setBlobCss(options.documentRef || globalThis.document, 'ocs-agency-theme', rootThemeCss(color), options);
}

export function applyAgencyBrandingPreview(color, options = {}) {
  const safe = normalizeBrandColor(color, '#1d1d1f');
  return setBlobCss(options.documentRef || globalThis.document, 'ocs-agency-branding-preview-theme', `[data-agency-profile-preview]{background-color:${safe}}`, options);
}

export function clearAgencyBrandingPreview(documentRef = globalThis.document, urlApi = globalThis.URL) {
  const link = documentRef?.getElementById('ocs-agency-branding-preview-theme');
  if (!link) return false;
  revokePreviousBlob(link, urlApi);
  link.remove();
  return true;
}

export function applyTenantAgencyTheme(agencyId, settingsVersion, documentRef = globalThis.document) {
  if (!AGENCY_ID.test(agencyId || '') || !Number.isSafeInteger(settingsVersion) || settingsVersion < 1 || !documentRef?.head) return null;
  const link = stylesheet(documentRef, 'ocs-agency-theme');
  revokePreviousBlob(link, globalThis.URL);
  const href = `/v1/agency/theme.css?agencyId=${encodeURIComponent(agencyId)}&version=${settingsVersion}`;
  if (link.getAttribute?.('href') !== href) link.href = href;
  if (link.dataset) delete link.dataset.cssText;
  return href;
}

export function removeAgencyTheme(documentRef = globalThis.document, urlApi = globalThis.URL) {
  const link = documentRef?.getElementById('ocs-agency-theme');
  if (!link) return false;
  revokePreviousBlob(link, urlApi);
  link.remove();
  return true;
}

export function publicPortalBrandForeground(color) {
  const safe = normalizeBrandColor(color, '#1a2b4d');
  const values = [1,3,5].map(start => parseInt(safe.slice(start,start+2),16)/255).map(value => value <= 0.04045 ? value/12.92 : ((value+0.055)/1.055)**2.4);
  const luminance = values[0]*0.2126+values[1]*0.7152+values[2]*0.0722;
  return (luminance+0.05)/0.05 >= 1.05/(luminance+0.05) ? '#000000' : '#ffffff';
}
export function applyPublicPortalBrandingTheme(color, options = {}) {
  const safe = normalizeBrandColor(color, '#1a2b4d');
  return setBlobCss(options.documentRef || globalThis.document, 'ocs-public-portal-branding-theme', `body.ocs-public-portal{--ocs-portal-brand:${safe};--ocs-portal-on-brand:${publicPortalBrandForeground(safe)}}`, options);
}
export function clearPublicPortalBrandingTheme(documentRef = globalThis.document, urlApi = globalThis.URL) {
  const link = documentRef?.getElementById('ocs-public-portal-branding-theme');
  if (!link) return false;
  revokePreviousBlob(link,urlApi);link.remove();return true;
}
