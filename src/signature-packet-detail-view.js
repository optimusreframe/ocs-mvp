export function renderSelectedSignatureDetail(screen, packet, language, translate) {
  const selectedPanel = screen.querySelector('.card.thirdcol');
  let detail = screen.querySelector('.signature-local-selected-detail');
  if (!packet) {
    detail?.remove();
    if (selectedPanel) selectedPanel.hidden = false;
    return;
  }
  if (!detail) {
    detail = document.createElement('div');
    detail.className = 'card thirdcol signature-local-selected-detail';
    detail.setAttribute('aria-live', 'polite');
    selectedPanel?.after(detail);
  }
  detail.replaceChildren();
  const heading = document.createElement('div');
  heading.className = 'cardhead';
  const title = document.createElement('div');
  title.className = 'cardtitle';
  title.textContent = `${translate('Selected packet ·', language)} ${packet.title || translate('Demo signature', language)}`;
  const badge = document.createElement('span');
  badge.className = 'pill amber';
  badge.textContent = translate(packet.status || 'Draft local', language);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn sm';
  close.dataset.signatureClose = '';
  close.textContent = language === 'en' ? 'Back to packets' : 'Volver a paquetes';
  close.setAttribute('aria-label', language === 'en' ? 'Return to signature packets' : 'Volver a la lista de paquetes de firma');
  heading.append(title, badge, close);
  detail.append(heading);
  const message = document.createElement('p');
  message.className = 'module-note';
  message.textContent = translate('Local demo · no legal signature, signed PDF, or external contact.', language);
  detail.append(message);
  const fields = [
    ['Claim', packet.relatedClaim || 'Agency · no claim'],
    ['Document', packet.documentTitle || 'Document not associated'],
    ['Signer', packet.signer || 'No demo signer'],
    ['Provider', packet.provider || 'OCS native · demo'],
    ['Status', packet.status || 'Draft local'],
    ['Updated', new Date(packet.updatedAt || packet.createdAt || Date.now()).toLocaleString(language === 'es' ? 'es' : 'en')],
  ];
  for (const [label, value] of fields) {
    const row = document.createElement('div');
    row.className = 'kv';
    const name = document.createElement('span');
    name.textContent = translate(label, language);
    const result = document.createElement('b');
    result.textContent = translate(value, language);
    row.append(name, result);
    detail.append(row);
  }
  detail.hidden = false;
  if (selectedPanel) selectedPanel.hidden = true;
}

export function renderSignatureIntentCapture(panel, { stage, open, intents = [], language = 'es', validateIntent, onSubmit, onCancel } = {}) {
  panel?.querySelector('[data-signature-intent-capture]')?.remove();
  if (!panel || !open || typeof validateIntent !== 'function') return;
  const signer = stage === 0
    ? { signerKey: 'policyholder_2', signerDisplayName: 'Luis Gonzalez' }
    : stage === 1 ? { signerKey: 'agency', signerDisplayName: 'Alex Parker' } : null;
  if (!signer) return;
  const es = language !== 'en';
  const form = document.createElement('form');
  form.className = 'signature-demo-intent';
  form.dataset.signatureIntentCapture = '';
  form.noValidate = true;
  const title = document.createElement('h3');
  title.className = 'cardtitle';
  title.textContent = es ? `Intención de demo · ${signer.signerDisplayName}` : `Demo intent · ${signer.signerDisplayName}`;
  form.append(title);
  const note = document.createElement('p');
  note.className = 'module-note';
  note.textContent = es
    ? 'Simulación local: no verifica identidad, no captura una firma electrónica y no genera un documento legal.'
    : 'Local simulation: it does not verify identity, capture an electronic signature, or create a legal document.';
  form.append(note);
  const nameLabel = document.createElement('label');
  nameLabel.className = 'field';
  nameLabel.textContent = es ? `Escribe el nombre demo: ${signer.signerDisplayName}` : `Enter the demo name: ${signer.signerDisplayName}`;
  const nameInput = document.createElement('input');
  nameInput.name = 'signerName';
  nameInput.type = 'text';
  nameInput.autocomplete = 'off';
  nameInput.maxLength = 80;
  nameInput.setAttribute('aria-describedby', 'signature-demo-intent-error');
  nameLabel.append(nameInput);
  form.append(nameLabel);
  const consentLabel = document.createElement('label');
  consentLabel.className = 'import-collection';
  const consentInput = document.createElement('input');
  consentInput.name = 'consent';
  consentInput.type = 'checkbox';
  consentLabel.append(consentInput, document.createTextNode(es
    ? 'Confirmo que deseo avanzar esta simulación local no vinculante.'
    : 'I confirm that I want to advance this non-binding local simulation.'));
  form.append(consentLabel);
  const priorIntents = document.createElement('p');
  priorIntents.className = 'smalltxt';
  const count = intents.filter((item) => item?.signerKey === signer.signerKey && item?.mode === 'local_demo_intent').length;
  priorIntents.textContent = es ? `Intenciones de demo registradas para este paso: ${count}.` : `Demo intents recorded for this step: ${count}.`;
  form.append(priorIntents);
  const error = document.createElement('p');
  error.id = 'signature-demo-intent-error';
  error.className = 'messagepreview error';
  error.setAttribute('role', 'alert');
  error.hidden = true;
  form.append(error);
  const actions = document.createElement('div');
  actions.className = 'actions';
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'btn sm primary';
  submit.textContent = es ? 'Registrar intención · demo' : 'Record intent · demo';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn sm';
  cancel.textContent = es ? 'Cancelar' : 'Cancel';
  cancel.addEventListener('click', (event) => { event.stopImmediatePropagation(); onCancel?.(); });
  actions.append(submit, cancel);
  form.append(actions);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const result = validateIntent({ stage, signerName: nameInput.value, consent: consentInput.checked, language });
    if (!result.valid) {
      error.textContent = result.error;
      error.hidden = false;
      (consentInput.checked ? nameInput : consentInput).focus();
      return;
    }
    onSubmit?.(result);
  });
  panel.append(form);
  nameInput.focus();
}

export function renderSignaturePacketState(screen, { stage, projection, demoIntents = [], reminderAt, language = 'es' } = {}) {
  if (!screen) return;
  const english = language === 'en';
  const status = english ? (stage === 2 ? 'Intents complete · non-binding demo' : 'Waiting for demo intent') : projection.status;
  const body = screen.querySelector('tbody');
  const selectedRow = [...(body?.querySelectorAll('tr:not([data-signature-local-row])') || [])].find(row => row.cells[0]?.textContent.includes('SP-0449'));
  if (selectedRow) {
    selectedRow.cells[3].textContent = english
      ? `Maria · demo fixture · Luis ${projection.secondPolicyholderIntentRecorded ? 'intent recorded' : 'pending'} · Agency ${projection.agencySignerIntentRecorded ? 'intent recorded' : 'pending'}`
      : `Maria · fixture demo · Luis ${projection.secondPolicyholderIntentRecorded ? 'intención registrada' : 'pendiente'} · Agencia ${projection.agencySignerIntentRecorded ? 'intención registrada' : 'pendiente'}`;
    const badge = selectedRow.cells[5]?.querySelector('.pill');
    if (badge) { badge.textContent = status; badge.className = `pill ${stage === 2 ? 'green' : 'amber'}`; }
    const lastIntent = demoIntents.at(-1)?.recordedAt;
    selectedRow.cells[6].textContent = lastIntent
      ? (english ? `Local intent · ${new Date(lastIntent).toLocaleString()} · not a legal signature` : `Intención local · ${new Date(lastIntent).toLocaleString()} · no es firma legal`)
      : reminderAt
        ? (english ? `Simulated reminder · ${new Date(reminderAt).toLocaleString()}` : `Recordatorio simulado · ${new Date(reminderAt).toLocaleString()}`)
        : (english ? 'No intent recorded · demo' : 'Sin intención registrada · demo');
  }
  const selectedPanel = screen.querySelector('.card.thirdcol');
  if (!selectedPanel) return;
  const badge = selectedPanel.querySelector('.cardhead .pill');
  if (badge) { badge.textContent = status; badge.className = `pill ${stage === 2 ? 'green' : 'amber'}`; }
  for (const row of selectedPanel.querySelectorAll('.kv')) {
    const key = row.querySelector('span')?.textContent.trim();
    const value = row.querySelector('b');
    if (!value) continue;
    if (key === 'Policyholder 1') value.textContent = english ? 'Maria Gonzalez · synthetic fixture' : 'Maria Gonzalez · fixture sintético';
    if (key === 'Policyholder 2') value.textContent = english
      ? `Luis Gonzalez · ${projection.secondPolicyholderIntentRecorded ? 'demo intent recorded' : 'pending'}`
      : `Luis Gonzalez · ${projection.secondPolicyholderIntentRecorded ? 'intención demo registrada' : 'pendiente'}`;
    if (key === 'Agency signer') value.textContent = english
      ? `Alex Parker · ${projection.agencySignerIntentRecorded ? 'demo intent recorded' : 'after policyholders'}`
      : `Alex Parker · ${projection.agencySignerIntentRecorded ? 'intención demo registrada' : 'después de los policyholders'}`;
  }
  const stepButton = selectedPanel.querySelector('[data-signature-step]');
  if (stepButton) {
    stepButton.disabled = stage >= 2;
    stepButton.textContent = english
      ? (stage === 0 ? 'Record Luis demo intent' : stage === 1 ? 'Record Alex demo intent' : 'Demo sequence complete')
      : (stage === 0 ? 'Registrar intención de Luis · demo' : stage === 1 ? 'Registrar intención de Alex · demo' : 'Secuencia demo completada');
  }
  const reminderButton = [...selectedPanel.querySelectorAll('button')].find(button => /simulate reminder|send reminder/i.test(button.textContent));
  if (reminderButton) reminderButton.disabled = stage >= 2;
}

export function renderSignaturePacketPreview(module, stage, setPrimaryActionVisible, language = 'es') {
  const body = document.getElementById('modalBody');
  if (!body) return;
  const es = language !== 'en';
  body.replaceChildren();
  const note = document.createElement('p');
  note.className = 'module-note';
  note.setAttribute('role', 'status');
  note.textContent = es ? 'Vista de paquete sintético. No se generó ni se firmó un PDF, y ningún archivo fue enviado.' : 'Synthetic packet preview. No PDF was created or signed, and no file was sent.';
  body.append(note);
  const progress = module.signatureDemoPacketProjection(stage);
  const fields = [
    [es ? 'Paquete' : 'Packet', 'SP-0449 · demo'],
    [es ? 'Documento' : 'Document', 'PA Agreement · v4 · demo'],
    ['Policyholder 1', es ? 'Maria Gonzalez · fixture demo; sin firma' : 'Maria Gonzalez · demo fixture; no signature'],
    ['Policyholder 2', `Luis Gonzalez · ${progress.secondPolicyholderIntentRecorded ? (es ? 'intención demo registrada' : 'demo intent recorded') : (es ? 'pendiente' : 'pending')}`],
    [es ? 'Agencia' : 'Agency', `Alex Parker · ${progress.agencySignerIntentRecorded ? (es ? 'intención demo registrada' : 'demo intent recorded') : (es ? 'después de los policyholders' : 'after policyholders')}`],
    [es ? 'Estado' : 'Status', es ? progress.status : progress.stage >= 2 ? 'Intents complete · non-binding demo' : 'Waiting for demo intent'],
    [es ? 'Proveedor' : 'Provider', es ? 'OCS nativo · sin conexión' : 'OCS native · disconnected'],
  ];
  for (const [label, value] of fields) {
    const row = document.createElement('div');
    row.className = 'kv';
    const name = document.createElement('span');
    name.textContent = label;
    const result = document.createElement('b');
    result.textContent = value;
    row.append(name, result);
    body.append(row);
  }
  document.getElementById('modalTitle').textContent = es ? 'Vista previa del paquete · demo' : 'Packet preview · demo';
  document.getElementById('modalDesc').textContent = es ? 'Solo metadatos sintéticos · no es un documento firmado' : 'Synthetic metadata only · no signed document';
  delete body.dataset.formAction;
  setPrimaryActionVisible(false);
  document.getElementById('modalback').classList.add('show');
}
