import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { changeDocumentViewerState, normalizeDocumentViewerState } from './document-viewer-state.js';

test('document viewer state normalizes persisted values into safe finite steps', () => {
  assert.deepEqual(normalizeDocumentViewerState({ zoom: 1.26, rotation: 451 }), { zoom: 1.3, rotation: 90 });
  assert.deepEqual(normalizeDocumentViewerState({ zoom: 8, rotation: -90 }), { zoom: 1.8, rotation: 270 });
  assert.deepEqual(normalizeDocumentViewerState({ zoom: 'invalid', rotation: null }), { zoom: 1, rotation: 0 });
});

test('document viewer controls update zoom and rotation without exceeding bounds', () => {
  assert.deepEqual(changeDocumentViewerState({ zoom: 1, rotation: 0 }, '＋'), { zoom: 1.1, rotation: 0 });
  assert.deepEqual(changeDocumentViewerState({ zoom: 1, rotation: 270 }, 'Rotate'), { zoom: 1, rotation: 0 });
  assert.deepEqual(changeDocumentViewerState({ zoom: 1, rotation: 270 }, 'rotate'), { zoom: 1, rotation: 0 });
  assert.deepEqual(changeDocumentViewerState({ zoom: 1, rotation: 0 }, 'zoom-in'), { zoom: 1.1, rotation: 0 });
  assert.deepEqual(changeDocumentViewerState({ zoom: 1, rotation: 0 }, 'zoom-out'), { zoom: 0.9, rotation: 0 });
  assert.deepEqual(changeDocumentViewerState({ zoom: 0.6, rotation: 0 }, '−'), { zoom: 0.6, rotation: 0 });
  assert.deepEqual(changeDocumentViewerState({ zoom: 1.8, rotation: 0 }, '+'), { zoom: 1.8, rotation: 0 });
});

test('document viewer markup and handlers use finite CSS state instead of an inline-style selector', async () => {
  const [markup, app, styles] = await Promise.all([
    fullDemoShellHtml,
    readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),
    readFile(new URL('./static-inline-styles.css', import.meta.url), 'utf8'),
  ]);
  const viewer = markup.slice(markup.indexOf('<section id="viewer"'), markup.indexOf('</section>', markup.indexOf('<section id="viewer"')));
  assert.match(viewer, /class="[^"]*document-viewer-page[^"]*" data-viewer-zoom="10" data-viewer-rotation="0"/);
  assert.match(viewer, /class="viewer-version-count"/);
  assert.match(viewer, /class="viewer-version-history"/);
  assert.match(viewer, /data-viewer-demo-visibility-toggle aria-pressed="false"/);
  for (const action of ['download', 'add-version', 'zoom-out', 'zoom-in', 'rotate', 'visibility']) {
    assert.match(viewer, new RegExp(`data-viewer-action="${action}"`), `${action} has a locale-independent action identifier`);
  }
  assert.match(viewer, /Preview preference · not published/);
  assert.match(app, /querySelector\('#viewer \.document-viewer-page'\)/);
  assert.match(app, /button\.matches\('#viewer \[data-viewer-action\]'\)/);
  assert.match(app, /changeDocumentViewerState\(\{zoom:state\.viewerZoom,rotation:state\.viewerRotation\},action\)/);
  assert.match(app, /if\(action==='download'\)[\s\S]*?downloadLocalBlob/);
  assert.doesNotMatch(app, /screenId === 'viewer' && \/\^download\$\/i\.test\(label\)/);
  assert.doesNotMatch(app, /screenId === 'viewer' && \/add version\/i\.test\(label\)/);
  assert.doesNotMatch(app, /\.card\[style\*="background:#e9e9eb"\].*viewer/);
  assert.match(styles, /\.document-viewer-page\[data-viewer-zoom="18"\]/);
  assert.match(styles, /\.document-viewer-page\[data-viewer-rotation="270"\]/);
  assert.match(app, /action === 'viewer-add-version'[\s\S]*?state\.viewerVersions\.push\(\{ id: makeId\('DOCV'\), createdAt: now\(\) \}\)/);
  assert.match(app, /data-viewer-version-delete[\s\S]*?Eliminar versión demo/);
  assert.match(app, /El nombre y contenido no se guardan/);
  assert.match(app, /viewerVisibilityBadge\.textContent = viewerVisibilityIsCustomer \? 'Sí · preview demo' : 'No · preview interno'/);
  assert.match(app, /if\(action==='visibility'\)[\s\S]*?state\.viewerVisibility=state\.viewerVisibility==='Cliente · demo'\?'Interno · demo':'Cliente · demo'/);
  assert.match(viewer, /does not publish to the portal/);
});
