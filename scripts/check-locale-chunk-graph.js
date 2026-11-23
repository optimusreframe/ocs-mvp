import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distRoot = path.join(projectRoot, 'dist');
const assetsRoot = path.join(distRoot, 'assets');
const html = await readFile(path.join(distRoot, 'index.html'), 'utf8');
const assetFiles = await readdir(assetsRoot);
const scriptEntry = html.match(/<script\b[^>]*\bsrc="([^"]+\.js)"/i)?.[1];
assert.ok(scriptEntry, 'built index.html must have one external JavaScript entry');

const preloadedAssets = [...html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+\.js)"/gi)]
  .map(([, href]) => path.basename(href));
const catalogAssets = assetFiles.filter((name) => /^portal-preview-translations-(?:es|en)-.+\.js$/.test(name));
const importPreviewAssets = assetFiles.filter((name) => /^import-studio-preview-.+\.js$/.test(name));
const documentStudioPdfAssets = assetFiles.filter((name) => /^document-studio-pdf-.+\.js$/.test(name));
const aiAssistantAssets = assetFiles.filter((name) => /^ai-assistant-demo-.+\.js$/.test(name));
const aiPolicyAssets = assetFiles.filter((name) => /^ai-policy-.+\.js$/.test(name));
const emailWorkspaceAssets = assetFiles.filter((name) => /^email-workspace-view-.+\.js$/.test(name));
const portalAccessViewAssets = assetFiles.filter((name) => /^portal-demo-access-view-.+\.js$/.test(name));
const signaturePacketDemoAssets = assetFiles.filter((name) => /^signature-packet-demo-.+\.js$/.test(name));
const portalAppointmentAssets = assetFiles.filter((name) => /^portal-appointment-.+\.js$/.test(name));
const staffAuthGateAssets = assetFiles.filter((name) => /^staff-auth-gate-view-.+\.js$/.test(name));
const adminSettingsViewAssets = assetFiles.filter((name) => /^admin-settings-view-.+\.js$/.test(name));
const savedReportFilterAssets = assetFiles.filter((name) => /^saved-report-filters-.+\.js$/.test(name));
const syntheticEmailAttachmentAssets = assetFiles.filter((name) => /^synthetic-email-attachment-.+\.js$/.test(name));
const fullDemoAssets = assetFiles.filter((name) => /^full-demo-(?!screen-shell-).+\.js$/.test(name));
const staffRoleCapabilitiesAdminAssets = assetFiles.filter((name) => /^staff-role-capabilities-admin-.+\.js$/.test(name));
const fullDemoStyleAssets = assetFiles.filter((name) => /^full-demo-.+\.css$/.test(name));
const demoShellAssets = assetFiles.filter((name) => /^full-demo-screen-shell-.+\.js$/.test(name));
assert.equal(catalogAssets.length, 2, 'Spanish and English translation catalogs must be separate build assets');
assert.deepEqual(new Set(catalogAssets.map((name) => name.match(/translations-(es|en)-/)?.[1])), new Set(['es', 'en']));
assert.ok(!preloadedAssets.some((name) => name.startsWith('portal-preview-translations-')), 'locale catalogs must not be preloaded by index.html');
assert.equal(importPreviewAssets.length, 1, 'Import Center preview tools must be a separate feature asset');
assert.ok(!preloadedAssets.some((name) => name.startsWith('import-studio-preview-')), 'Import Center preview tools must not be preloaded by index.html');
assert.equal(documentStudioPdfAssets.length, 1, 'Document Studio PDF generation must be a separate feature asset');
assert.ok(!preloadedAssets.some((name) => name.startsWith('document-studio-pdf-')), 'Document Studio PDF generation must not be preloaded before the user requests it');
assert.equal(aiAssistantAssets.length, 1, 'Ask OCS demo logic must be a separate feature asset');
assert.equal(aiPolicyAssets.length, 1, 'Ask OCS authorization policy must be a separate feature asset');
assert.equal(emailWorkspaceAssets.length, 1, 'Email workspace view must be a separate feature asset');
assert.equal(portalAccessViewAssets.length, 1, 'Customer portal login and access view must be a separate feature asset');
assert.equal(signaturePacketDemoAssets.length, 1, 'signature packet interaction logic must be a separate feature asset');
assert.ok(!preloadedAssets.some((name) => name.startsWith('signature-packet-demo-')), 'signature packet controls must not be preloaded before opening Signatures');
assert.equal(portalAppointmentAssets.length, 1, 'Portal appointment actions must be a separate feature asset');
assert.ok(!preloadedAssets.some((name) => name.startsWith('portal-appointment-')), 'Portal appointment logic must not be preloaded before entering the Portal');
assert.equal(staffAuthGateAssets.length, 1, 'staff access and claim creation must be a separate feature asset');
assert.ok(!preloadedAssets.some((name) => name.startsWith('staff-auth-gate-view-')), 'staff access and claim creation must not preload before staff access is needed');
assert.equal(fullDemoAssets.length, 1, 'The full OCS demo must remain a separate entry asset');
assert.equal(fullDemoStyleAssets.length, 1, 'The full OCS demo styles must remain a separate entry asset');
assert.equal(demoShellAssets.length, 1, 'Demo route markup must be delivered in one separate shell asset');
assert.ok(!preloadedAssets.some((name) => name.startsWith('full-demo-screen-shell-')), 'demo route markup must not preload on first-run onboarding');
assert.ok(!/id="(?:dashboard|claims|claim|customer|portal)"/.test(html), 'route screens must not be embedded in the initial HTML');
assert.ok(html.includes('id="create-agency"'), 'first-run onboarding must remain present in the initial HTML');
assert.ok((await stat(path.join(distRoot, 'index.html'))).size < 60000, 'initial HTML should stay below 60 kB after route shell extraction');
assert.ok(!preloadedAssets.some((name) => name.startsWith('full-demo-')), 'first-run onboarding must not preload the full app JavaScript');
assert.ok(!fullDemoStyleAssets.some((name) => html.includes(name)), 'first-run onboarding must not load the full app stylesheet');
assert.ok(!preloadedAssets.some((name) => name.startsWith('ai-assistant-demo-') || name.startsWith('ai-policy-')), 'Ask OCS helper assets must not be preloaded before a conversation needs them');
assert.ok(!preloadedAssets.some((name) => name.startsWith('email-workspace-view-')), 'Email workspace view must not be preloaded before the user opens Email');
assert.ok(!preloadedAssets.some((name) => name.startsWith('portal-demo-access-view-')), 'Customer portal access view must not be preloaded before the user opens the Portal');
assert.ok(!assetFiles.some((name) => /^attachment-quarantine-workspace-.+\.js$/.test(name)), 'local Admin-only attachment quarantine workspace must not be included in the production demo');

const builtJavaScript = new Map(await Promise.all(assetFiles
  .filter((name) => name.endsWith('.js'))
  .map(async (name) => [name, await readFile(path.join(assetsRoot, name), 'utf8')])));
const entryCode = builtJavaScript.get(path.basename(scriptEntry));
assert.ok(entryCode, 'entry script must exist in dist/assets');
assert.match(entryCode, /import\([^)]*demo-bootstrap/, 'realm router must defer the staff/demo bootstrap');
assert.match(entryCode, /import\([^)]*portal-public-entry/, 'realm router must defer the public Portal');
const demoBootstrapEntries = [...builtJavaScript].filter(([name]) => /^demo-bootstrap-.+\.js$/.test(name));
assert.equal(demoBootstrapEntries.length, 1, 'staff/demo bootstrap must remain separate from the public router');
const demoBootstrapCode = demoBootstrapEntries[0][1];
assert.match(demoBootstrapCode, /import\([^)]*full-demo/, 'staff/demo bootstrap must import the app dynamically after startup preparation');
assert.match(demoBootstrapCode, /import\([^)]*full-demo-screen-shell/, 'staff/demo bootstrap must load the route shell on demand');
assert.match(demoBootstrapCode, /mountFullDemoScreens/, 'staff/demo bootstrap must mount route screens before loading the app module');
assert.ok(!preloadedAssets.some(name => /^(demo-bootstrap|portal-public-entry)-/.test(name)), 'neither realm may preload before routing');
const fullDemoEntry = [...builtJavaScript].find(([name]) => name === fullDemoAssets[0]);
assert.ok(fullDemoEntry, 'the app module must exist as its own build asset');
assert.ok(fullDemoEntry[1].includes(importPreviewAssets[0]), 'the app must request Import Center preview tools dynamically');
assert.ok(fullDemoEntry[1].includes(documentStudioPdfAssets[0]), 'the app must request Document Studio PDF generation dynamically');
assert.ok(fullDemoEntry[1].includes(aiAssistantAssets[0]) && fullDemoEntry[1].includes(aiPolicyAssets[0]), 'Ask OCS must request its logic and policy dynamically');
assert.ok(fullDemoEntry[1].includes(emailWorkspaceAssets[0]), 'the app must request the Email workspace view dynamically');
assert.ok(fullDemoEntry[1].includes(portalAccessViewAssets[0]), 'the app must request the Customer portal access view dynamically');
assert.ok(fullDemoEntry[1].includes(signaturePacketDemoAssets[0]), 'the app must request signature packet controls dynamically');
assert.ok(fullDemoEntry[1].includes(portalAppointmentAssets[0]), 'the app must request appointment logic dynamically on the Portal route');
assert.ok(fullDemoEntry[1].includes(staffAuthGateAssets[0]), 'the app must request the staff gate and claim creation view dynamically after staff access is needed');
assert.equal(adminSettingsViewAssets.length, 1, 'agency settings renderer must be emitted as one lazy module');
assert.equal(savedReportFilterAssets.length, 1, 'saved report filter transformations must be emitted as a lazy Reports module');
assert.ok(fullDemoEntry[1].includes(savedReportFilterAssets[0]), 'Reports must request its filter transformations lazily');
assert.ok(!preloadedAssets.includes(savedReportFilterAssets[0]) && !html.includes(savedReportFilterAssets[0]), 'saved report filters must wait until Reports is opened');
assert.equal(syntheticEmailAttachmentAssets.length, 1, 'the synthetic email sample PDF generator must be emitted as a separate lazy module');
assert.ok(fullDemoEntry[1].includes(syntheticEmailAttachmentAssets[0]), 'the email view must request the synthetic PDF generator dynamically on explicit download');
assert.ok(!preloadedAssets.includes(syntheticEmailAttachmentAssets[0]) && !html.includes(syntheticEmailAttachmentAssets[0]), 'the synthetic PDF generator must not load before the user requests its sample download');
assert.ok(fullDemoEntry[1].includes(adminSettingsViewAssets[0]), 'the app must request agency settings renderer dynamically');
assert.ok(!preloadedAssets.includes(adminSettingsViewAssets[0]) && !html.includes(adminSettingsViewAssets[0]), 'agency settings renderer must wait until its route needs it');
assert.equal(staffRoleCapabilitiesAdminAssets.length, 1, 'staff role capability editor must remain a distinct lazy Admin feature');
assert.ok(staffRoleCapabilitiesAdminAssets.every((name) => !preloadedAssets.includes(name) && !html.includes(name)), 'staff role capability editor must not preload with first-run onboarding');
assert.ok(!fullDemoEntry[1].includes('role-capability-labels.js') && !fullDemoEntry[1].includes('Publicar documentos en el portal'), 'production full-demo must not contain the local role capability label catalog');
assert.ok(!assetFiles.some((name) => name.startsWith('portal-delivery-key-admin-view-')), 'local API-only key lifecycle Admin view must not ship in the production frontend');

const catalogReferences = [...builtJavaScript]
  .filter(([, code]) => catalogAssets.some((name) => code.includes(name)))
  .map(([name]) => name);
assert.equal(catalogReferences.length, 1, 'one locale loader must own the dynamic catalog imports');
assert.match(catalogReferences[0] || '', /^portal-preview-i18n-.+\.js$/, 'the application translator must remain an independent lazy module');
assert.ok(!catalogReferences.some((name) => name === path.basename(scriptEntry)), 'first-run entrypoint must not reference locale catalogs');
assert.ok(!preloadedAssets.some((name) => catalogReferences.includes(name)), 'locale runtime and catalogs must not be preloaded on first-run onboarding');

const sizes = Object.fromEntries(await Promise.all([
  ...catalogAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...preloadedAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...documentStudioPdfAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...aiAssistantAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...aiPolicyAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...emailWorkspaceAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...portalAccessViewAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...signaturePacketDemoAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...portalAppointmentAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...staffAuthGateAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...adminSettingsViewAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...fullDemoAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...demoShellAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
  ...fullDemoStyleAssets.map(async (name) => [name, (await stat(path.join(assetsRoot, name))).size]),
]));
console.log(JSON.stringify({ status: 'pass', localeAssets: catalogAssets.length, importPreviewAssets: importPreviewAssets.length, documentStudioPdfAssets: documentStudioPdfAssets.length, aiAssistantAssets: aiAssistantAssets.length, aiPolicyAssets: aiPolicyAssets.length, emailWorkspaceAssets: emailWorkspaceAssets.length, portalAccessViewAssets: portalAccessViewAssets.length, signaturePacketDemoAssets: signaturePacketDemoAssets.length, portalAppointmentAssets: portalAppointmentAssets.length, staffAuthGateAssets: staffAuthGateAssets.length, adminSettingsViewAssets: adminSettingsViewAssets.length, demoShellAssets: demoShellAssets.length, modulepreloads: preloadedAssets.length, localeCatalogsPreloaded: false, localeRuntimePreloaded: false, importPreviewPreloaded: false, documentStudioPdfPreloaded: false, aiAssistantPreloaded: false, emailWorkspacePreloaded: false, portalAccessPreloaded: false, signaturePacketDemoPreloaded: false, portalAppointmentPreloaded: false, staffAuthGatePreloaded: false, adminSettingsPreloaded: false, demoShellPreloadedOnFirstRun: false, fullDemoPreloadedOnFirstRun: false, fullDemoStylesLoadedOnFirstRun: false, localAttachmentQuarantineExcludedFromProduction: true, localPortalKeyAdminExcludedFromProduction: true, assetBytes: sizes }));
