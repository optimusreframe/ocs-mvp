import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
const html = fullDemoShellHtml;

test('report and signature CSV code loads only when an export action is selected', () => {
  assert.doesNotMatch(source, /import\s*\{\s*downloadCsvRows\s*\}\s*from/);
  assert.doesNotMatch(source, /import\s*\{\s*buildReportSnapshotRows\s*\}\s*from/);
  assert.match(source, /import\('\.\/local-csv-export\.js'\)/);
  assert.match(source, /kind==='report'\?import\('\.\/report-snapshot-export\.js'\)/);
  assert.match(source, /if\(!button\.isConnected\|\|document\.querySelector\('\.screen\.active'\)\?\.id!==screenId\)return/);
  assert.match(source, /button\.disabled=true;const original=button\.textContent;button\.textContent='Preparando CSV demo/);
  assert.match(html, /<section id="reports"[\s\S]*?<button class="btn primary">Export<\/button>/);
  assert.ok(source.includes("if (screenId === 'reports' && /^(?:export|export report snapshot)$/i.test(label))"));
  assert.ok(source.includes("void downloadDemoCsv(button,'report');return true;"));
  assert.match(source, /screenId === 'signatures' && \/export demo activity\/i\.test\(label\)[\s\S]*?downloadDemoCsv\(button,'signature-audit'\)/);
  assert.match(source, /catch\(error\)\{toast\(`No se pudo generar el CSV demo:/);
});

test('saved report filter helpers load only after Reports opens and recover from a failed chunk', () => {
  assert.doesNotMatch(source, /import\s*\{[^}]*savedReportFilters[^}]*\}\s*from\s*['"]\.\/saved-report-filters\.js['"]/);
  assert.match(source, /import\('\.\/saved-report-filters\.js'\)/);
  assert.match(source, /if\(route==='reports'\)ensureSavedReportFilterTools\(\)/);
  assert.ok(source.includes("setSavedReportControlsBlocked(screen,true);"));
  assert.ok(source.includes("if(document.querySelector('.screen.active')?.id!=='reports'||!screen.isConnected)return;\n    screen.removeAttribute('aria-busy');setSavedReportControlsBlocked(screen,false);status.remove();applyReportFilters();"));
  assert.match(source, /No se pudieron cargar los filtros guardados\. Reintenta\./);
  assert.match(source, /retry\.addEventListener\('click',\(\)=>ensureSavedReportFilterTools\(screen\),\{once:true\}\)/);
});
