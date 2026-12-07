import {
  captureWelcomeTemplateField,
  discardWelcomeTemplateDraft,
  welcomeTemplateDirty,
  welcomeTemplateReadVersion,
  welcomeTemplateValues,
} from './staff-welcome-template-editor.js';

export function renderStaffWelcomeTemplate({
  document: doc = globalThis.document,
  state,
  owner,
  save,
  refresh,
  render,
  uiLanguage = 'es',
}) {
  const en = uiLanguage === 'en';
  const t = (es, english) => en ? english : es;
  const root = doc.createElement('section');
  root.className = 'ocs-staff-claim-welcome';
  root.dataset.staffWelcomeTemplate = '';
  root.dataset.portalTranslate = 'off';
  const el = (tag, text) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const live = node => (!owner || owner.current()) && node.isConnected !== false && root.contains(node);

  root.append(
    el('h3', t('Plantilla de bienvenida del cliente · ES/EN', 'Client Welcome template · ES/EN')),
    el('p', t(
      'Se usará para crear un borrador con ambas variantes, que revisa una persona antes de aprobar. Ningún email se envía. Variables: {{agency_name}}, {{claim_number}}, {{policyholder_name}}.',
      'Used to create a bilingual draft for human review before approval. No email is sent. Variables: {{agency_name}}, {{claim_number}}, {{policyholder_name}}.',
    )),
  );

  if (state.welcomeLoading && !state.welcomeTemplate) {
    const loading = el('p', t('Cargando plantilla guardada…', 'Loading saved template…'));
    loading.setAttribute('role', 'status');
    loading.dataset.staffWelcomeTemplateLoading = '';
    root.append(loading);
    return root;
  }

  if (!state.welcomeTemplate) {
    if (state.welcomeError) {
      const error = el('p', t('No se pudo guardar o cargar la plantilla: ', 'Could not save or load the template: ') + state.welcomeError);
      error.setAttribute('role', 'alert');
      root.append(error);
    }
    const reload = el('button', t('Releer plantilla guardada', 'Reload saved template'));
    reload.type = 'button';
    reload.className = 'btn';
    reload.disabled = state.welcomeLoading || state.welcomeSaving;
    reload.dataset.staffWelcomeTemplateAction = 'refresh';
    reload.dataset.staffWelcomeTemplateRefresh = '';
    reload.addEventListener('click', () => {
      if (live(reload) && !reload.disabled) void refresh();
    });
    root.append(reload);
    return root;
  }

  const version = el('p');
  const versionLabel = el('span', t('Versión leída de la plantilla', 'Template version read'));
  const versionValue = el('span', ' · ' + welcomeTemplateReadVersion(state, owner));
  versionValue.dataset.staffWelcomeTemplateVersion = '';
  versionValue.setAttribute('data-portal-translate', 'off');
  version.append(versionLabel, versionValue);
  root.append(version);

  const pending = state.welcomeRetry;
  const values = welcomeTemplateValues(state, owner);
  const blocked = Boolean(pending || state.welcomeSaving || state.welcomeLoading || !state.welcomeCanWrite);
  if (pending) {
    const note = el('p', t(
      'La respuesta pudo perderse. Reintenta para resolver el mismo guardado; la plantilla está bloqueada.',
      'The response may have been lost. Retry to resolve the same save; the template is locked.',
    ));
    note.className = 'ocs-staff-auth-note';
    note.setAttribute('role', 'status');
    note.dataset.staffWelcomeTemplateRetryNotice = '';
    root.append(note);
  }

  const specs = [
    ['subject', t('Asunto · inglés', 'Subject · English'), 'data-staff-welcome-subject', false, 200],
    ['body', t('Contenido · inglés', 'Content · English'), 'data-staff-welcome-body', true, 4000],
    ['subjectEs', t('Asunto · español', 'Subject · Spanish'), 'data-staff-welcome-subject-es', false, 200],
    ['bodyEs', t('Contenido · español', 'Content · Spanish'), 'data-staff-welcome-body-es', true, 4000],
  ];
  for (const [key, labelText, attribute, multiline, max] of specs) {
    const label = el('label', labelText);
    const readableText = !state.welcomeCanWrite;
    const input = el(multiline || readableText ? 'textarea' : 'input');
    input.name = 'welcomeTemplate:' + key;
    input.maxLength = max;
    input.required = true;
    input.value = values[key];
    input.disabled = blocked && !readableText;
    if (multiline) input.rows = 5;
    if (readableText) {
      input.readOnly = true;
      input.tabIndex = 0;
      input.rows = multiline ? 8 : 4;
      input.className = 'ocs-staff-welcome-readonly-text';
      if (!multiline) input.dataset.staffWelcomeTemplateReadonlySubject = '';
    }
    input.setAttribute(attribute, '');
    input.setAttribute('aria-label', labelText);
    input.addEventListener('input', () => {
      if (live(input) && !input.disabled && !input.readOnly && captureWelcomeTemplateField(state, owner, key, input.value)) {
        discard.disabled = !welcomeTemplateDirty(state, owner);
      }
    });
    input.addEventListener('change', () => {
      if (live(input) && !input.disabled && !input.readOnly && captureWelcomeTemplateField(state, owner, key, input.value)) {
        discard.disabled = !welcomeTemplateDirty(state, owner);
      }
    });
    label.append(input);
    root.append(label);
  }

  if (!state.welcomeTemplate?.subjectEs || !state.welcomeTemplate?.bodyEs) {
    root.append(el('p', t(
      'Esta agencia aún no tiene texto español guardado. Configúralo para activar el Welcome bilingüe; no se traducirá automáticamente.',
      'This agency has no saved Spanish text yet. Configure it to enable bilingual Welcome; no automatic translation is used.',
    )));
  }
  if (state.welcomeLoading) {
    const loading = el('p', t('Cargando plantilla guardada…', 'Loading saved template…'));
    loading.setAttribute('role', 'status');
    loading.dataset.staffWelcomeTemplateLoading = '';
    root.append(loading);
  }
  if (state.welcomeError) {
    const error = el('p', t('No se pudo guardar o cargar la plantilla: ', 'Could not save or load the template: ') + state.welcomeError);
    error.setAttribute('role', 'alert');
    root.append(error);
  }
  if (state.welcomeConflict) {
    root.append(el('p', t(
      'Se conservan tus cambios locales. Guardar los aplicará sobre la versión leída de la plantilla. No se guardó automáticamente.',
      'Your local changes are preserved. Saving applies them to the template version just read. Nothing was saved automatically.',
    )));
    const details = el('details');
    const title = el('summary', t('Versión leída de la plantilla', 'Template version read'));
    details.append(title);
    for (const key of specs.map(spec => spec[0])) {
      const text = el('p', state.welcomeTemplate?.[key] ?? '');
      text.setAttribute('data-portal-translate', 'off');
      text.className = 'ocs-staff-welcome-current-text';
      details.append(text);
    }
    root.append(details);
  }

  const button = (text, fn, disabled, action) => {
    const node = el('button', text);
    node.type = 'button';
    node.className = 'btn';
    node.disabled = disabled;
    node.dataset.staffWelcomeTemplateAction = action;
    if (action === 'save') node.dataset.staffWelcomeTemplateSave = '';
    if (action === 'discard') node.dataset.staffWelcomeTemplateDiscard = '';
    if (action === 'refresh') node.dataset.staffWelcomeTemplateRefresh = '';
    node.addEventListener('click', () => {
      if (live(node) && !node.disabled) void fn();
    });
    root.append(node);
    return node;
  };
  button(
    state.welcomeSaving
      ? t('Guardando plantilla…', 'Saving template…')
      : pending
        ? t('Reintentar guardado', 'Retry save')
        : state.welcomeConflict
          ? t('Guardar mis cambios sobre la versión leída', 'Save my changes on the version just read')
          : t('Guardar plantilla ES/EN', 'Save ES/EN template'),
    save,
    Boolean(state.welcomeLoading || state.welcomeSaving || !state.welcomeCanWrite || state.welcomeConflict && !state.welcomeConflictReady),
    'save',
  );
  const discard = button(
    t('Descartar cambios de bienvenida', 'Discard Welcome changes'),
    () => { if (discardWelcomeTemplateDraft(state, owner)) render(); },
    blocked || !welcomeTemplateDirty(state, owner),
    'discard',
  );
  button(
    t('Releer plantilla guardada', 'Reload saved template'),
    refresh,
    Boolean(state.welcomeLoading || state.welcomeSaving || pending),
    'refresh',
  );
  if (!state.welcomeCanWrite && state.welcomeTemplate) {
    const readOnly = el('p', t(
      'Acceso de solo lectura: se necesita approvals.write para cambiar esta plantilla.',
      'Read-only access: approvals.write is required to change this template.',
    ));
    readOnly.setAttribute('role', 'status');
    readOnly.dataset.staffWelcomeTemplateReadOnly = '';
    root.append(readOnly);
  }
  return root;
}
