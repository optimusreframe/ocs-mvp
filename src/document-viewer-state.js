export const DOCUMENT_VIEWER_ZOOM_MIN = 0.6;
export const DOCUMENT_VIEWER_ZOOM_MAX = 1.8;
export const DOCUMENT_VIEWER_ZOOM_STEP = 0.1;

export function normalizeDocumentViewerState(value = {}) {
  const rawZoom = Number(value.zoom);
  const zoom = Number.isFinite(rawZoom) ? Math.min(DOCUMENT_VIEWER_ZOOM_MAX, Math.max(DOCUMENT_VIEWER_ZOOM_MIN, Math.round(rawZoom * 10) / 10)) : 1;
  const rawRotation = Number(value.rotation);
  const rotation = Number.isFinite(rawRotation) ? ((Math.round(rawRotation / 90) * 90) % 360 + 360) % 360 : 0;
  return { zoom, rotation };
}

export function changeDocumentViewerState(value = {}, action = '') {
  const current = normalizeDocumentViewerState(value);
  const semanticAction = ({ rotate: 'Rotate', 'zoom-out': '−', 'zoom-in': '＋' })[action] || action;
  if (/rotate/i.test(semanticAction)) return { ...current, rotation: (current.rotation + 90) % 360 };
  if (/^(−|-)/.test(semanticAction)) return normalizeDocumentViewerState({ ...current, zoom: current.zoom - DOCUMENT_VIEWER_ZOOM_STEP });
  if (/^(＋|\+)/.test(semanticAction)) return normalizeDocumentViewerState({ ...current, zoom: current.zoom + DOCUMENT_VIEWER_ZOOM_STEP });
  return current;
}
