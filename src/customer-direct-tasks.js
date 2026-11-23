import { createStaffClaimsWorkspace } from './staff-claims-workspace.js';
import { translateCustomerPolicyIntakeText } from './customer-policy-intake-i18n.js';

export async function readCustomerDirectTasks({ agencyId, clientId, cursor = null, fetchImpl }) {
  const client = createStaffClaimsWorkspace({ agencyId, fetchImpl });
  return client.readTasks({ claimId: null, clientId }, { cursor, limit: 25 });
}

export function renderCustomerDirectTasks(container, { clientId, page, language = 'es', canCreate = false, pageError = '', busy = false, onOpen, onCreate, onMore }) {
  const t = value => translateCustomerPolicyIntakeText(value, language);
  const el = (tag, text, className = '') => { const node = document.createElement(tag); node.textContent = text; node.className = className; return node; };
  const button = (text, action) => { const node = el('button', t(text), 'btn sm'); node.type = 'button'; node.dataset.customerTaskControl = ''; node.disabled = busy; node.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); action(); }); return node; };
  container.append(el('p', t('Solo tareas vinculadas directamente a este cliente. Las tareas de sus claims se consultan dentro de cada expediente.'), 'module-note'));
  if (canCreate) container.append(button('＋ Nueva tarea de cliente', onCreate));
  if (!page.items.length) container.append(el('p', t('Este cliente no tiene tareas directas visibles.'), 'smalltxt'));
  const states = { open: ['Abierta', 'Open'], in_progress: ['En progreso', 'In progress'], blocked: ['Bloqueada', 'Blocked'], done: ['Completada', 'Completed'], cancelled: ['Cancelada', 'Cancelled'] };
  const priorities = { low: ['Baja', 'Low'], normal: ['Normal', 'Normal'], high: ['Alta', 'High'], urgent: ['Urgente', 'Urgent'] };
  for (const item of page.items) {
    if (item.clientId !== clientId || item.claimId !== null) continue;
    const row = el('article', '', 'local-customer-api-row'); row.dataset.customerDirectTask = item.id;
    const title = el('strong', item.title); title.setAttribute('data-ocs-locale-preserve', ''); title.dataset.portalTranslate = 'off';
    const localeIndex = language === 'en' ? 1 : 0;
    const due = item.dueAt ? new Date(item.dueAt).toLocaleString(language === 'en' ? 'en' : 'es') : t('Sin fecha');
    row.append(title, el('span', `${states[item.status]?.[localeIndex] || item.status} · ${priorities[item.priority]?.[localeIndex] || item.priority} · ${due}`, 'smalltxt'), button('Abrir tarea', () => onOpen(item.id)));
    container.append(row);
  }
  if (pageError) { const error = el('p', pageError, 'module-note'); error.setAttribute('role', 'alert'); container.append(error); }
  if (page.nextCursor) container.append(button(pageError ? 'Reintentar página siguiente' : 'Cargar siguientes', onMore));
}
