import { appendPortalClaimWorkspace } from './portal-public-claim-view.js';
const copy = {
  es: {
    title: 'Portal de clientes', language: 'Idioma', login: 'Acceder a mis claims', method: 'Cómo identificarte', claim: 'Claim y código postal', contactMethod: 'Contacto, código postal y apellido', claimNumber: 'Número de claim', contact: 'Correo electrónico o teléfono', zip: 'Código postal', lastName: 'Apellido', continue: 'Continuar', channels: 'Elige dónde recibir el código', choose: 'Selecciona un canal verificado', noChannels: 'No hay canales verificados disponibles. Contacta con tu agencia.', send: 'Enviar código', code: 'Código de verificación', codeHint: 'Introduce los seis dígitos del mensaje. La entrega puede tardar unos minutos.', verify: 'Verificar y acceder', cancel: 'Cancelar acceso', logout: 'Cerrar sesión', loading: 'Comprobando acceso…', sending: 'Procesando…', unavailable: 'El acceso no está disponible en este momento.', error: 'No pudimos completar la operación. Reintenta o contacta con tu agencia.', denied: 'No se pudo verificar la información. Revisa los datos e inténtalo de nuevo.', recovery: 'Para continuar, confirma el cierre del acceso anterior.', retry: 'Reintentar', claims: 'Mis claims', empty: 'No hay claims disponibles para tu acceso.', reading: 'Cargando claims…', readError: 'No pudimos cargar los claims. Los datos anteriores se han retirado.', more: 'Ver más claims', first: 'Volver al inicio', documents: 'Documentos publicados', noDocuments: 'No hay documentos publicados.', progress: 'Estado', in_progress: 'En proceso', completed: 'Completado', loss: 'Tipo de pérdida', date: 'Fecha de pérdida', refresh: 'Actualizar', paused: 'El acceso está en pausa. Se comprobará la sesión al volver.', download: 'Descargar', email: 'Correo', sms: 'SMS',
  },
  en: {
    title: 'Client portal', language: 'Language', login: 'Access my claims', method: 'How to identify yourself', claim: 'Claim and ZIP code', contactMethod: 'Contact, ZIP code and last name', claimNumber: 'Claim number', contact: 'Email address or phone', zip: 'ZIP code', lastName: 'Last name', continue: 'Continue', channels: 'Choose where to receive your code', choose: 'Select a verified channel', noChannels: 'No verified channels are available. Contact your agency.', send: 'Send code', code: 'Verification code', codeHint: 'Enter the six digits from your message. Delivery may take a few minutes.', verify: 'Verify and sign in', cancel: 'Cancel sign-in', logout: 'Sign out', loading: 'Checking access…', sending: 'Processing…', unavailable: 'Access is unavailable right now.', error: 'We could not complete this action. Try again or contact your agency.', denied: 'The information could not be verified. Check your details and try again.', recovery: 'Confirm that your previous access is closed before continuing.', retry: 'Try again', claims: 'My claims', empty: 'No claims are available for your access.', reading: 'Loading claims…', readError: 'We could not load your claims. Previous details have been removed.', more: 'More claims', first: 'Back to the beginning', documents: 'Published documents', noDocuments: 'No published documents.', progress: 'Status', in_progress: 'In progress', completed: 'Completed', loss: 'Loss type', date: 'Date of loss', refresh: 'Refresh', paused: 'Access is paused. Your session will be checked when you return.', download: 'Download', email: 'Email', sms: 'SMS',
  },
};

export function renderPublicPortal(root, { state, language, error, privateState, workspace = { claimId: null }, branding = null, logo = null, actions, focus = true }) {
  const d = root.ownerDocument; const t = copy[language];
  const node = (tag, content, className) => { const el = d.createElement(tag); if (content) el.textContent = content; if (className) el.className = className; return el; };
  const button = (text, action, secondary = false) => { const el = node('button', text, secondary ? 'ocs-portal-secondary' : ''); el.type = 'button'; el.addEventListener('click',event=>{if(el.isConnected&&root.contains(el))action(event);}); return el; };
  const field = (form, name, label, { required = true, ...attrs } = {}) => {
    const wrap = node('label', label); const input = node('input'); input.name = name; input.required = required;
    for (const [key, value] of Object.entries(attrs)) input.setAttribute(key, value);
    wrap.append(input); form.append(wrap); return input;
  };
  const submit = (form, label, action) => { const control = node('button', label); control.type = 'submit'; form.append(control); form.addEventListener('submit', event => { event.preventDefault(); if(form.isConnected&&root.contains(form))action(new FormData(form)); }); };
  const header = node('header', null, 'ocs-portal-header');
  const identity=node('div',null,'ocs-portal-brand-identity'),brandRow=node('div',null,'ocs-portal-brand-row');brandRow.append(node('span','OCS','ocs-portal-wordmark'));
  const image=node('img',null,'ocs-portal-agency-logo');image.dataset.portalAgencyLogo='';image.alt='';image.setAttribute('role','presentation');image.hidden=true;image.addEventListener('error',()=>actions.logoError?.(image.getAttribute('src')));brandRow.append(image);identity.append(brandRow);
  const agencyName=node('span',branding?.displayName??'','ocs-portal-agency-name');agencyName.dataset.portalAgencyName='';agencyName.hidden=!branding;identity.append(agencyName);header.append(identity);
  const langLabel = node('label', t.language); const lang = node('select'); lang.name = 'language'; lang.id = 'ocs-portal-language'; langLabel.htmlFor = lang.id;
  for (const [value, label] of [['es', 'Español'], ['en', 'English']]) { const option = node('option', label); option.value = value; lang.append(option); }
  lang.value = language; lang.addEventListener('change', () => actions.language(lang.value)); const languageControl = node('div', null, 'ocs-portal-language-control'); languageControl.append(langLabel, lang); header.append(languageControl);
  const content = node('section', null, 'ocs-portal-panel');
  const heading = node('h1', t.title); heading.tabIndex = -1; content.append(heading);
  if (error) { const alert = node('p', error === 401 ? t.denied : t.error, 'ocs-portal-error'); alert.setAttribute('role', 'alert'); content.append(alert); }
  const status = text => { const el = node('p', text); el.setAttribute('role', 'status'); content.append(el); };
  const s = state.status;
  if (s === 'anonymous') {
    content.append(node('h2', t.login));
    const form = node('form'); const label = node('label', t.method); const method = node('select'); method.name = 'method'; method.id = 'ocs-portal-method'; label.htmlFor = method.id;
    for (const [value, text] of [['claim_zip', t.claim], ['contact_zip_last_name', t.contactMethod]]) { const option = node('option', text); option.value = value; method.append(option); }
    form.append(label, method);
    const fields = node('div'); form.append(fields);
    const showFields = () => {
      fields.replaceChildren();
      if (method.value === 'claim_zip') field(fields, 'claimNumber', t.claimNumber, { maxlength: '120', autocomplete: 'off' });
      else { field(fields, 'contact', t.contact, { maxlength: '254', autocomplete: 'username' }); field(fields, 'lastName', t.lastName, { maxlength: '100', autocomplete: 'family-name' }); }
      field(fields, 'zipCode', t.zip, { pattern: '[0-9]{5}(-[0-9]{4})?', inputmode: 'numeric', autocomplete: 'postal-code', maxlength: '10' });
    };
    method.addEventListener('change', showFields); showFields();
    submit(form, t.continue, data => actions.credentials(Object.fromEntries(data))); content.append(form);
  } else if (s === 'selecting-channel') {
    content.append(node('h2', t.channels));
    if (!state.channels.length) status(t.noChannels);
    else {
      const form = node('form'); const label = node('label', t.choose); const select = node('select'); select.name = 'deliveryChannel'; select.id = 'ocs-portal-channel'; label.htmlFor = select.id; select.required = true;
      const empty = node('option', t.choose); empty.value = ''; select.append(empty);
      for (const item of state.channels) { const option = node('option', `${t[item.channel]} · ${item.maskedDestination}`); option.value = item.channel; select.append(option); }
      form.append(label, select); submit(form, t.send, data => actions.channel(data.get('deliveryChannel'))); content.append(form);
    }
    content.append(button(t.cancel, actions.logout, true));
  } else if (s === 'challenge') {
    content.append(node('p', t.codeHint)); const form = node('form');
    field(form, 'code', t.code, { pattern: '[0-9]{6}', minlength: '6', maxlength: '6', inputmode: 'numeric', autocomplete: 'one-time-code' });
    submit(form, t.verify, data => actions.code(data.get('code'))); content.append(form, button(t.cancel, actions.logout, true));
  } else if (s === 'authenticated') {
    const toolbar = node('div', null, 'ocs-portal-actions'); toolbar.append(button(t.refresh, actions.refresh, true), button(t.logout, actions.logout, true)); const claimsHeading = node('h2', t.claims); claimsHeading.dataset.portalClaimsHeading = ''; claimsHeading.tabIndex = -1; content.append(toolbar, claimsHeading);
    if (privateState.status === 'paused') status(t.paused);
    else if (privateState.status === 'error') { status(t.readError); content.append(button(t.retry, () => actions.claims())); }
    else if (!privateState.page) status(t.reading);
    else {
      const { page } = privateState;
      if (!page.items.length) status(t.empty);
      for (const claim of page.items) {
        const article = node('article', null, 'ocs-portal-claim'); article.append(node('h3', claim.claimNumber));
        if (page.visibility.progress) for (const [label, value] of [[t.progress, t[claim.status]], [t.loss, claim.lossType], [t.date, claim.lossDate]]) if (value) article.append(node('p', `${label}: ${value}`));
        if (page.visibility.documents) {
          article.append(node('h4', t.documents));
          if (!claim.documents.length) article.append(node('p', t.noDocuments));
          const list = node('ul');
          for (const doc of claim.documents) { const li = node('li'); li.append(button(`${t.download}: ${doc.fileName}`, event => actions.download(claim.id, doc.id, event.currentTarget), true)); list.append(li); }
          article.append(list);
        }
        appendPortalClaimWorkspace(article, { claim, visibility: page.visibility, workspace, language, actions });
        content.append(article);
      }
      if (page.nextCursor) content.append(button(t.more, () => actions.claims(page.nextCursor)));
      if (privateState.cursor) content.append(button(t.first, () => actions.claims(), true));
    }
  } else if (['logout-failed', 'revocation-required'].includes(s)) {
    status(t.recovery); content.append(button(t.logout, actions.logout));
  } else if (['unconfigured', 'unavailable'].includes(s)) {
    status(t.unavailable); content.append(button(t.retry, actions.retry));
  } else status(['sending-code', 'verifying', 'checking-credentials', 'signing-out'].includes(s) ? t.sending : t.loading);
  root.replaceChildren(header, content);
  updatePublicPortalLogo(root,branding&&logo?.version===branding.version?logo:null);
  if (focus) heading.focus({ preventScroll: true });
}

/** Metadata updates must never reconstruct a customer's in-progress form. */
export function updatePublicPortalBranding(root,branding){
  const name=root.querySelector('[data-portal-agency-name]');
  if(name){name.textContent=branding?.displayName??'';name.hidden=!branding;}
}

/** Header-only image updates preserve customer fields, input nodes and focus. */
export function updatePublicPortalLogo(root,logo){
 const image=root.querySelector('[data-portal-agency-logo]');if(!image)return;
 const valid=logo&&Number.isSafeInteger(logo.version)&&logo.version>0&&typeof logo.url==='string'&&logo.url.startsWith('blob:');
 if(valid){if(image.getAttribute('src')!==logo.url)image.setAttribute('src',logo.url);image.hidden=false;}
 else{image.hidden=true;image.removeAttribute('src');}
}
