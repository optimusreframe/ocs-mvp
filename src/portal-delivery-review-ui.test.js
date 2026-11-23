import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('./full-demo.css', import.meta.url), 'utf8');
const keyView = await readFile(new URL('./portal-delivery-key-admin-view.js', import.meta.url), 'utf8');

test('portal delivery review is discoverable as an approval tab and has loading, error, and empty states', () => {
  const renderer = source.match(/function renderPortalDeliveryReviews\(panel\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(source, /\['delivery','Entregas ambiguas'\]/);
  assert.match(renderer, /Cargando entregas de la agencia/);
  assert.match(renderer, /No se pudo cargar la bandeja/);
  assert.match(renderer, /No hay entregas ambiguas pendientes para esta agencia/);
  assert.match(renderer, /portalDeliveryReviewAction='refresh'/);
  assert.match(renderer, /portalDeliveryReviewAction='more'/);
});

test('key lifecycle proposals are discoverable as an Admin approval tab and fetch tenant metadata pages', () => {
  const loader = source.match(/async function loadPortalDeliveryKeyChanges\(\{append=false\}=\{\}\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const renderer = keyView.match(/export function renderPortalDeliveryKeyChanges\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(source, /\['keys','Cambios de key ID'\]/);
  assert.match(source, /view==='keys'&&\(state\.roleDemo!=='Admin'/);
  assert.match(loader, /\/v1\/portal-delivery\/key-changes/);
  assert.match(loader, /appendCursorPage/);
  assert.match(loader, /La API local devolvió metadatos de propuesta inválidos/);
  assert.match(loader, /localApprovals\.view==='keys'/);
  assert.match(renderer, /Cargando solicitudes de la agencia/);
  assert.match(renderer, /No se pudo cargar la bandeja/);
  assert.match(renderer, /No hay solicitudes de cambios de key ID/);
  assert.match(renderer, /dataset\.portalKeyChangeFilter/);
  assert.match(renderer, /dataset\.portalKeyChangeForm/);
});

test('Admin key lifecycle view is lazy-loaded and ignores stale route renders', () => {
  const loader = source.match(/function renderPortalDeliveryKeyChanges\(panel\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(loader, /import\('\.\/portal-delivery-key-admin-view\.js'\)/);
  assert.match(loader, /Cargando administración de keys de portal/);
  assert.match(loader, /No se pudo cargar la administración de keys de portal/);
  assert.match(loader, /Reintentar/);
  assert.match(loader, /panel\.isConnected/);
  assert.match(loader, /\.screen\.active/);
  assert.match(loader, /localApprovals\.view==='keys'/);
  assert.match(loader, /portalDeliveryKeyAdminViewRequest/);
});

test('lazy key lifecycle render is bound to the Admin actor, agency context, mode, and verified capabilities', () => {
  const loader = source.match(/function renderPortalDeliveryKeyChanges\(panel\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(loader, /const actor=localApprovalRequestActor\(\),role=state\.roleDemo,mode=staffAuthSession\.snapshot\.mode,context=localApprovalContext\(\)/);
  assert.match(loader, /role==='Admin'/);
  assert.match(loader, /state\.roleDemo===role/);
  assert.match(loader, /staffAuthSession\.snapshot\.mode===mode/);
  assert.match(loader, /actor===localApprovalRequestActor\(\)/);
  assert.match(loader, /context===localApprovalContext\(\)/);
  assert.match(loader, /localApiHasCapability\('approvals\.read'\)&&localApiHasCapability\('approvals\.decide'\)/);
  assert.match(loader, /La vista de lifecycle requiere Admin y permisos verificados/);
  assert.match(loader, /if\(!isAuthorized\(\)\)\{deny\(\);return\}/);
});

test('key inventory is Admin-only, tenant-scoped, paginated, and the proposal form selects a registered key ID', () => {
  const loader = source.match(/async function loadPortalDeliveryKeyInventory\(\{append=false\}=\{\}\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const renderer = keyView.match(/export function renderPortalDeliveryKeyChanges\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(loader, /\/v1\/portal-delivery\/key-ids/);
  assert.match(loader, /state\.roleDemo!=='Admin'/);
  assert.match(loader, /appendCursorPage/);
  assert.match(loader, /retainedCiphertexts/);
  assert.match(renderer, /portal-key-inventory-title/);
  assert.match(renderer, /Ciphertext retenido/);
  assert.match(renderer, /dataset\.portalKeyChangeKeySelect/);
  assert.match(renderer, /Selecciona un key ID registrado/);
  assert.match(renderer, /key\.retainedCiphertexts/);
  assert.doesNotMatch(renderer, /item\.(?:ciphertext|secret|keyMaterial|recipient|payload)/i);
});

test('key lifecycle decisions use a distinct reviewer, ETag, idempotency, and explicit confirmation', () => {
  const submit = source.match(/async function submitPortalDeliveryKeyChange\(form\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const decision = source.match(/async function confirmPortalDeliveryKeyChangeDecision\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(decision, /Promise\.all\(\[loadPortalDeliveryKeyChanges\(\),loadPortalDeliveryKeyInventory\(\),loadPortalDeliveryKeyHistory\(\)\]\)/);
  const renderer = keyView.match(/export function renderPortalDeliveryKeyChanges\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(submit, /idempotency-key/);
  assert.match(submit, /Un segundo Admin debe revisarla/);
  assert.match(decision, /localApprovalRequestActor\(\)/);
  assert.match(decision, /item\.requestedByMe/);
  assert.match(decision, /if-match/);
  assert.match(decision, /idempotency-key/);
  assert.match(renderer, /Confirmar decisión independiente/);
  assert.match(source, /mode==='refresh'\)\{void loadPortalDeliveryKeyChanges\(\);void loadPortalDeliveryKeyInventory\(\);void loadPortalDeliveryKeyHistory\(\)\}/);
  assert.match(renderer, /item\.requestedByMe/);
  assert.match(renderer, /No introduzcas contraseñas, tokens ni bytes de clave/);
  assert.doesNotMatch(renderer, /item\.(?:requestedBy|reviewedBy)(?!Me)\b|item\.(?:ciphertext|secret|keyMaterial|recipient|payload)/i);
});

test('review controls require review capabilities and a human confirmation before recording', () => {
  const renderer = source.match(/function renderPortalDeliveryReviews\(panel\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const decision = source.match(/async function confirmPortalDeliveryReviewDecision\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(source, /!localApiHasCapability\('approvals\.read'\)\|\|!localApiHasCapability\('approvals\.decide'\)/);
  assert.match(renderer, /Confirmar decisión de revisión/);
  assert.match(renderer, /portalDeliveryReviewAction='confirm'/);
  assert.match(decision, /if-match/);
  assert.match(decision, /idempotency-key/);
});

test('changing demo role invalidates pending Portal review decisions and reloads the approval view', () => {
  const start = source.indexOf("window.addEventListener('change',event=>{if(event.target?.id!=='roleSwitcher')return;setTimeout(()=>{localApprovals.reviewerMode=false;");
  const end = source.indexOf("window.addEventListener('change',event=>{if(event.target?.id!=='roleSwitcher')return;localApprovals.claimReferenceRequest", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const roleChange = source.slice(start, end);
  assert.match(roleChange, /localDeliveryReviews\.request\+\+/);
  assert.match(roleChange, /localDeliveryReviews\.actor=''/);
  assert.match(roleChange, /localDeliveryReviews\.items=\[\]/);
  assert.match(roleChange, /localDeliveryReviews\.pending=null/);
  assert.match(roleChange, /localDeliveryReviews\.busy=false/);
  assert.match(roleChange, /localApprovals\.view='proposals'/);
  assert.match(roleChange, /if\(document\.querySelector\('\.screen\.active'\)\?\.id==='approvals'\)loadLocalApprovals\(\)/);
});

test('review list shows only delivery metadata and explicitly avoids resending or external calls', () => {
  const renderer = source.match(/function renderPortalDeliveryReviews\(panel\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(renderer, /No se muestran destinatarios, contenido ni recibos/);
  assert.match(renderer, /nunca reenvía ni contacta Gmail, Vonage/);
  assert.match(renderer, /item\.attempts/);
  assert.doesNotMatch(renderer, /item\.(?:destination|recipient|message|payload|receipt|providerResponse)/i);
  assert.match(source, /La entrega no se reenvió/);
});

test('review table changes to labeled cards on narrow viewports without an internal scroll container', () => {
  const renderer = source.match(/function renderPortalDeliveryReviews\(panel\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(renderer, /td\.dataset\.label=label/);
  assert.match(styles, /@media\(max-width:720px\)\{\.portal-delivery-review-queue \.tablewrap\{overflow:visible\}/);
  assert.match(styles, /\.portal-delivery-review-queue td\[data-label\]::before\{content:attr\(data-label\)/);
});

test('key lifecycle queue converts table rows to labeled cards on narrow viewports without an internal scrollbar', () => {
  const renderer = keyView.match(/export function renderPortalDeliveryKeyChanges\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(renderer, /td\.dataset\.label=label/);
  assert.match(styles, /@media\(max-width:720px\)\{\.portal-key-change-queue \.tablewrap\{overflow:visible\}/);
  assert.match(styles, /\.portal-key-change-queue td\[data-label\]::before\{content:attr\(data-label\)/);
});


test('key lifecycle history is Admin-only, append-only, paginated, minimized, and rendered without an internal scrollbar', () => {
  const loader = source.match(/async function loadPortalDeliveryKeyHistory\(\{append=false\}=\{\}\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const renderer = keyView.match(/export function renderPortalDeliveryKeyChanges\(panel, context\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(loader, /\/v1\/portal-delivery\/key-history/);
  assert.match(loader, /state\.roleDemo!=='Admin'/);
  assert.match(loader, /appendCursorPage/);
  assert.match(loader, /actorIsMe/);
  assert.match(renderer, /Historial de lifecycle · solo lectura/);
  assert.match(renderer, /history-refresh/);
  assert.match(renderer, /history-more/);
  assert.match(renderer, /Admin autorizado/);
  assert.doesNotMatch(renderer, /item\.(?:actorId|eventId|ciphertext|secret|keyMaterial|payload)/i);
  assert.match(styles, /@media\(max-width:720px\)\{\.portal-key-change-queue \.tablewrap\{overflow:visible\}/);
});
