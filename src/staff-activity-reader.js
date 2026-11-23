import {captureStaffClaimMutationScope} from './staff-claim-assignment.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
const allowed = context => context.staffCapabilitiesVerified && context.staffCanReadActivity;
export function captureStaffHistoryScope(context, generationField = 'staffActivityGeneration') {
  const base = captureStaffClaimMutationScope(context), generation = context[generationField], version = context.staffClaimsDetail?.version, clientId = context.staffClaimsSelectedClientId;
  const owner = () => base.current() && context[generationField] === generation && context.staffClaimsRequestedClaimId === base.claimId && context.staffClaimsSelectedClientId === clientId && context.staffClaimsDetail?.clientId === clientId;
  const matches = () => context.staffClaimsDetail?.version === version;
  return {...base, owner, matches, current: () => owner() && matches() && allowed(context)};
}
const capture = context => captureStaffHistoryScope(context);
export function guardStaffActivityAction(context, action) {
  const scope = capture(context), page = context.staffActivityPage;
  return () => {if (scope.current() && !context.staffActivityLoading && context.staffActivityPage === page) return action();};
}
export async function loadStaffActivityWithContext(context, cursor = null) {
  if (!allowed(context) || !context.staffClaimsDetail || context.staffActivityLoading) return;
  const previous = capture(context), parent = context.staffActivityPage;
  if (!previous.current() || cursor !== null && (!parent || parent.claimId !== previous.claimId || !cursor || cursor !== parent.nextCursor)) return;
  context.staffActivityGeneration++;const scope = capture(context);
  const active = () => scope.current() && context.staffActivityPage === parent;
  context.staffActivityLoading = true;context.staffActivityError = '';context.staffActivityRetryCursor = cursor;context.renderStaffAuthGate();
  try {
    const client = await context.staffClaimsClientForSession();if (!active()) return;
    const page = await client.readActivity(scope.claimId, cursor);if (!active()) return;
    if (page.claimId !== scope.claimId) throw Error('La actividad recibida no pertenece al claim solicitado.');
    if (cursor && page.nextCursor === cursor) throw Error('La página de actividad no avanzó. Relee el historial.');
    const items = cursor ? [...parent.items] : [], ids = new Set(items.map(item => item.id));
    context.staffActivityPage = {...page, items: [...items, ...page.items.filter(item => {if (ids.has(item.id)) return false;ids.add(item.id);return true;})]};context.staffActivityRetryCursor = null;
  } catch (error) {
    if (!active()) return;
    if (error.status === 401) {context.staffCapabilitiesVerified = false;await redactStaffClaimScopeAfterDeniedRead(context, error, {...scope, current: scope.owner});return;}
    if ([403, 404].includes(error.status)) {context.redactStaffActivityAfterDeniedRead(error.message);return;}
    context.staffActivityError = error.message;
  } finally {
    if (scope.owner()) {
      if (!allowed(context)) context.redactStaffActivityAfterDeniedRead('El acceso al historial debe verificarse de nuevo.');
      else {if (!scope.matches()) {context.staffActivityPage = null;context.staffActivityRetryCursor = null;context.staffActivityError = 'El expediente cambió. Relee su actividad.';}context.staffActivityLoading = false;context.renderStaffAuthGate();}
    }
  }
}
export function refreshStaffActivityWithContext(context) {
  if (!allowed(context) || !capture(context).current()) return;
  context.staffActivityGeneration++;context.staffActivityLoading = false;context.staffActivityPage = null;context.staffActivityError = '';context.staffActivityRetryCursor = null;
  return loadStaffActivityWithContext(context);
}
export function renderStaffActivityPanel(context) {
  const panel = document.createElement('section');panel.className = 'ocs-staff-claim-operations';
  const heading = document.createElement('h2');heading.textContent = 'Actividad del expediente';panel.append(heading);
  if (!allowed(context) || !capture(context).current()) {const denied = document.createElement('p');denied.className = 'ocs-staff-auth-note';denied.textContent = 'El acceso al historial no está verificado.';panel.append(denied);return panel;}
  if (context.staffActivityPage && context.staffActivityPage.claimId !== context.staffClaimsRequestedClaimId) {const hidden = document.createElement('p');hidden.textContent = 'La actividad almacenada no corresponde al expediente actual.';const reload = document.createElement('button');reload.type = 'button';reload.className = 'btn sm';reload.textContent = 'Releer actividad';reload.disabled = context.staffActivityLoading;reload.addEventListener('click', guardStaffActivityAction(context, () => context.loadStaffActivity()));panel.append(hidden, reload);return panel;}
  if (context.staffActivityLoading) {const loading = document.createElement('p');loading.setAttribute('role', 'status');loading.textContent = 'Cargando actividad…';panel.append(loading);}
  if (context.staffActivityError) {const error = document.createElement('p');error.dataset.authError = '';error.setAttribute('role', 'alert');error.textContent = context.staffActivityError;panel.append(error);const retry = document.createElement('button');retry.type = 'button';retry.className = 'btn sm';retry.textContent = 'Reintentar actividad';retry.disabled = context.staffActivityLoading;const cursor = context.staffActivityRetryCursor;retry.addEventListener('click', guardStaffActivityAction(context, () => context.loadStaffActivity(cursor)));panel.append(retry);}
  if (!context.staffActivityLoading && context.staffActivityPage?.items.length) {const list = document.createElement('ul');list.className = 'ocs-staff-activity-list';for (const event of context.staffActivityPage.items) {const row = document.createElement('li'), title = document.createElement('b'), meta = document.createElement('span');title.textContent = event.eventType === 'portal_request.created' ? 'Solicitud del portal creada' : event.eventType === 'portal_request.updated' ? 'Solicitud del portal actualizada' : event.eventType.replaceAll('.', ' · ');meta.textContent = `${event.objectType} · ${event.result} · ${new Date(event.occurredAt).toLocaleString()}`;row.append(title, meta);list.append(row);}panel.append(list);}
  else if (!context.staffActivityLoading && !context.staffActivityError) {const empty = document.createElement('p');empty.textContent = 'Aún no hay actividad visible para este rol.';panel.append(empty);}
  if (context.staffActivityPage?.nextCursor && !context.staffActivityError) {const more = document.createElement('button');more.type = 'button';more.className = 'btn sm';more.disabled = context.staffActivityLoading;more.textContent = 'Cargar actividad anterior';const cursor = context.staffActivityPage.nextCursor;more.addEventListener('click', guardStaffActivityAction(context, () => context.loadStaffActivity(cursor)));panel.append(more);}
  return panel;
}
