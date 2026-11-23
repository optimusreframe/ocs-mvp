const ONBOARDING_COPY = Object.freeze([
  ['Crear Agencia de Public Adjuster', 'Create Public Adjusting Agency'],
  ['Crea el espacio de trabajo de tu firma para organizar su equipo, clientes y claims.', 'Create your firm workspace to organize your team, clients, and claims.'],
  ['DEMO LOCAL: usa nombres ficticios. Los datos de contacto son de muestra y no se conservan; el nombre visible y el color solo personalizan esta demo en este navegador.', 'LOCAL DEMO: use fictional names. Contact details are samples and are not retained; the display name and color only personalize this demo in this browser.'],
  ['CONFIGURACIÓN INICIAL', 'INITIAL SETUP'],
  ['Información de la compañía', 'Company information'],
  ['Nombre legal de la compañía', 'Company legal name'],
  ['Nombre visible de la agencia *', 'Agency display name *'],
  ['Ej. Coastal Adjusting Demo', 'e.g. Coastal Adjusting Demo'],
  ['Email corporativo · demo', 'Business email · demo'],
  ['Teléfono de la compañía · demo', 'Company phone · demo'],
  ['Ciudad · demo', 'City · demo'],
  ['Sitio web · demo', 'Website · demo'],
  ['Estados donde opera con licencia', 'Licensed operating states'],
  ['＋ Agregar otro estado', '＋ Add another state'],
  ['Branding de la agencia', 'Agency branding'],
  ['Logo (vista previa local)', 'Logo (local preview)'],
  ['Color principal', 'Primary color'],
  ['Color sólido de marca', 'Solid brand color'],
  ['Usuario administrador inicial', 'Initial administrator'],
  ['Nombre del administrador · demo', 'Administrator name · demo'],
  ['Email del administrador · demo', 'Administrator email · demo'],
  ['La creación se guarda solo en esta demo. No se crea una cuenta, tenant real ni se envían invitaciones.', 'Creation is saved only in this demo. No real account or tenant is created, and no invitations are sent.'],
  ['Ver agencia de ejemplo', 'View sample agency'],
  ['Crear agencia de demostración', 'Create demo agency'],
  ['VISTA PREVIA DE LA AGENCIA', 'AGENCY PREVIEW'],
  ['Nombre de la agencia', 'Agency name'],
  ['Claims activos', 'Active claims'],
  ['4 usuarios', '4 users'],
  ['Clientes', 'Clients'],
  ['Ilimitados', 'Unlimited'],
  ['Espacio seguro de la agencia', 'Secure agency workspace'],
  ['Tu agencia tendrá', 'Your agency will have'],
  ['✓ Workspace independiente', '✓ Independent workspace'],
  ['✓ Roles y permisos configurables', '✓ Configurable roles and permissions'],
  ['✓ Portal personalizado para clientes', '✓ Personalized client portal'],
  ['✓ Claims, documentos y tareas en un solo lugar', '✓ Claims, documents, and tasks in one place'],
  ['Plan y modalidad de alojamiento se configuran al activar la licencia.', 'Plan and hosting mode are set when the license is activated.'],
  ['Prototipo visual · Datos ficticios', 'Visual prototype · Fictional data'],
  ['Otros', 'Other'],
]);

const ATTRIBUTES = ['title', 'aria-label', 'aria-description', 'placeholder', 'alt'];

export function translateOnboardingValue(value, language) {
  const normalized = String(language || '').toLowerCase().startsWith('es') ? 'es' : 'en';
  const entry = ONBOARDING_COPY.find(([spanish, english]) => normalized === 'en' ? value === spanish : value === english);
  return entry ? entry[normalized === 'en' ? 1 : 0] : value;
}

export function applyOnboardingLanguage(root, language) {
  if (!root) return 'es';
  const normalized = String(language || '').toLowerCase().startsWith('es') ? 'es' : 'en';
  const documentObject = root.ownerDocument || globalThis.document;
  const walker = documentObject?.createTreeWalker?.(root, documentObject?.defaultView?.NodeFilter?.SHOW_TEXT ?? 4);
  if (walker) {
    let node = walker.nextNode();
    while (node) {
      const original = node.nodeValue || '';
      const trimmed = original.trim();
      const translated = translateOnboardingValue(trimmed, normalized);
      if (translated !== trimmed) {
        const leading = original.match(/^\s*/)?.[0] || '';
        const trailing = original.match(/\s*$/)?.[0] || '';
        node.nodeValue = `${leading}${translated}${trailing}`;
      }
      node = walker.nextNode();
    }
  }
  for (const element of [root, ...(root.querySelectorAll?.('*') || [])]) {
    for (const attribute of ATTRIBUTES) {
      const value = element.getAttribute?.(attribute);
      if (!value) continue;
      const translated = translateOnboardingValue(value, normalized);
      if (translated !== value) element.setAttribute(attribute, translated);
    }
  }
  if (root.dataset) root.dataset.uiLanguage = normalized;
  if (root.ownerDocument?.documentElement) root.ownerDocument.documentElement.lang = normalized;
  return normalized;
}
