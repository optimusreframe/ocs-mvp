// Native dialogs are outside the DOM translation pipeline. Preserve event titles verbatim.
export function staffCalendarConfirmationMessage(kind,title='',language='es'){
 const en=/^en(?:-|$)/i.test(String(language));
 if(kind==='cancel')return en?`Cancel “${title}”? The appointment will remain in history.`:`¿Cancelar “${title}”? La cita permanecerá en el historial.`;
 if(kind==='complete')return en?'Mark this reminder as completed?':'¿Marcar este recordatorio como completado?';
 throw new TypeError('Unknown Calendar confirmation kind.');
}
