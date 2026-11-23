import { validateCalendarDateRange } from './calendar-date-range.js';
import {readCalendarCreationJournal} from './staff-calendar-creation-journal.js';
export function renderStaffCalendarRange(context) {
  const form = document.createElement('form'); form.className = 'ocs-staff-calendar-range';
  const claim = context.staffClaimsDetail?.id, auth = context.staffAuthSession?.snapshot;
  const core=context.staffClaimDetailReadIdentity,version=context.staffClaimsDetail?.version,claimsGeneration=context.staffClaimsGeneration,generation=context.staffCalendarGeneration,agency=auth?.selectedAgency;
  const identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};
  const pending=()=>{const journal=readCalendarCreationJournal(context);return Boolean(core?.calendarCommands?.blocksCreation?.()||journal.marker||journal.blocked||context.staffCalendarWrite&&journal.error)};
  const blocked = () => !claim || !context.staffCapabilitiesVerified || !context.staffCalendarRead || context.staffCalendarLoading || context.staffCalendarSaving || (context.staffCalendarFormOpen&&context.staffCalendarWrite) || Boolean(context.staffCalendarPendingMutation) || pending() || context.staffClaimsDetail?.id !== claim || context.staffAuthSession?.snapshot !== auth || context.staffClaimDetailReadIdentity!==core || core?.current?.()===false || context.staffClaimsDetail?.version!==version || context.staffClaimsGeneration!==claimsGeneration || context.staffCalendarGeneration!==generation || auth?.selectedAgency!==agency || Object.keys(identity).some(k=>agency?.[k]!==identity[k]);
  const range = context.staffCalendarSelectedRange || context.staffCalendarPagination?.range || {};
  const inputs = {};
  for (const [name, text] of [['from', 'Desde (incluido)'], ['to', 'Hasta (excluido)']]) {
    const label = document.createElement('label'); label.textContent = text;
    const input = document.createElement('input'); input.type = 'date'; input.name = name; input.required = true; input.min = '0001-01-01'; input.max = '9999-12-31'; input.value = range[name] || ''; input.disabled = blocked(); input.dataset.calendarFocusKey = `range:${name}`;
    label.append(input); form.append(label); inputs[name] = input;
  }
  const apply = document.createElement('button'); apply.type = 'submit'; apply.className = 'btn sm'; apply.textContent = 'Consultar rango'; apply.disabled = blocked(); apply.dataset.calendarFocusKey = 'range:apply'; apply.dataset.calendarRangeControl = '';
  const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'btn sm'; reset.textContent = 'Rango próximo'; reset.disabled = blocked(); reset.dataset.calendarFocusKey = 'range:reset'; reset.dataset.calendarRangeControl = '';
  const note = document.createElement('p'); note.textContent = 'El inicio se incluye y el fin se excluye. Los pendientes sin fecha inicial ignoran este rango.';
  const error = document.createElement('p'); error.setAttribute('role', 'alert');
  const commit = range => { if (blocked() || form.isConnected === false) return; context.staffCalendarSelectedRange = range; void context.loadStaffClaimCalendar(); };
  form.addEventListener('submit', event => { event.preventDefault(); if (blocked()) return; try { commit(validateCalendarDateRange(inputs.from.value, inputs.to.value)); } catch (failure) { error.textContent = failure.message; } });
  reset.addEventListener('click', () => commit(null));
  form.append(apply, reset, note, error); return form;
}
