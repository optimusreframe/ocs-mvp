export function renderAdminSettingsView(tab, {
  state,
  documentRef = globalThis.document,
  renderAiPolicySettings,
  renderAdminCustomFields,
  localAdminCustomFields,
  loadLocalAdminCustomFields,
  renderPortalVisibilitySettings,
  renderRetentionPolicySettings,
  canManageAgencyInvitations,
  openAgencyAccessAdmin,
}) {
  const key = tab.dataset.adminTab;
  const panel = documentRef.getElementById('adminSettingsPanel');
  const roleMatrix = documentRef.getElementById('adminRoleMatrix');
  const details = documentRef.getElementById('adminSettingsDetails');
  if (!panel || !roleMatrix || !details) return false;
  panel.setAttribute('aria-labelledby', tab.id);
  const isRoleMatrix = key === 'roles';
  roleMatrix.hidden = !isRoleMatrix;
  details.hidden = isRoleMatrix;
  details.setAttribute('aria-labelledby', tab.id);
  if (isRoleMatrix) return true;
  details.replaceChildren();
  const title = documentRef.createElement('h2');
  title.className = 'cardtitle';
  const description = documentRef.createElement('p');
  description.className = 'smalltxt';
  const action = documentRef.createElement('button');
  action.type = 'button';
  action.className = 'btn primary mt';
  if (key === 'users') {
    title.textContent = 'Users & invitations';
    description.textContent = state.uiLanguage === 'en'
      ? 'Manage agency memberships, access history, and invitation drafts using the local API. Draft invitations do not create accounts or send email.'
      : 'Administra membresías, historial de acceso y borradores de invitación mediante la API local. Los borradores no crean cuentas ni envían emails.';
    action.textContent = state.uiLanguage === 'en' ? 'Open memberships & invitations' : 'Abrir membresías e invitaciones';
    action.disabled = !canManageAgencyInvitations;
    action.addEventListener('click', () => openAgencyAccessAdmin?.());
    details.append(title, description, action);
    return true;
  } else {
    const linkedViews = {
      'custom-fields': { route: 'customdata', detail: 'Campos, relaciones y vistas configurables de la agencia demo.', button: 'Abrir Data workspace' },
      'claim-processes': { route: 'workflows', detail: 'Fases, requisitos, responsables y condiciones del proceso de claims.', button: 'Abrir Workflow Studio' },
      'required-documents': { route: 'documents', detail: 'Biblioteca documental ficticia y sus requisitos por claim.', button: 'Abrir Documents & templates' },
      'automation-rules': { route: 'automations', detail: 'Reglas y ejecuciones de automatización simuladas para esta agencia.', button: 'Abrir Automation rules' },
      'portal-visibility': { route: 'portal', detail: 'Estados y documentos visibles en el portal del cliente de demo.', button: 'Abrir Customer portal' },
      'offline-packages': { route: 'offline', detail: 'Políticas y paquetes offline simulados para el dispositivo.', button: 'Abrir Offline & sync' },
      'ai-limits': { route: 'ai', detail: 'Controles y límites de OCS Intelligence en modo demo.', button: 'Abrir OCS Intelligence' },
    };
    if (key === 'branding') {
      title.textContent = 'Branding & language';
      description.textContent = `${state.agency?.publicName || 'Agencia demo'} · El branding se guarda localmente. Idioma inicial según el dispositivo; ES/EN se cambia desde la barra superior, con traducciones globales aún pendientes. Tema: ${state.uiTheme || 'system'} · sigue el sistema salvo cambio manual.`;
      action.dataset.fullDemoAction = 'new-agency';
      action.textContent = 'Editar agencia y branding demo';
    } else if (key === 'ai-limits') {
      title.textContent = 'AI providers & limits';
      description.textContent = 'Ajusta el presupuesto ficticio, el modelo demo, las acciones permitidas y las fuentes de conocimiento. Nada se conecta a servicios reales.';
      action.dataset.screen = 'ai'; action.textContent = 'Abrir OCS Intelligence demo';
      details.append(title, description, action); renderAiPolicySettings(details); return true;
    } else if (key === 'custom-fields') {
      title.textContent = 'Base de datos configurable';
      description.textContent = 'Define campos de cliente y claim, sus opciones y los roles que pueden leerlos o editarlos. Se guardan en la API local de esta demo.';
      details.append(title, description); renderAdminCustomFields(details);
      if (!localAdminCustomFields.loaded && !localAdminCustomFields.busy) void loadLocalAdminCustomFields();
      return true;
    } else if (key === 'portal-visibility') {
      title.textContent = 'Portal visibility';
      description.textContent = 'Elige qué bloques de la vista previa del portal aparecen para el cliente de demo.';
      action.dataset.screen = 'portal'; action.textContent = 'Abrir Customer portal';
      details.append(title, description); renderPortalVisibilitySettings(details); details.append(action); return true;
    } else if (key === 'retention') {
      title.textContent = 'Retention & backups';
      description.textContent = 'Define propuestas de conservación por clase de datos. La vista previa solo cuenta registros; no borra ni activa políticas.';
      details.append(title, description); renderRetentionPolicySettings(details); return true;
    } else {
      const view = linkedViews[key];
      if (!view) return false;
      title.textContent = tab.textContent.trim();
      description.textContent = `${view.detail} La configuración es de demostración y no conecta cuentas ni servicios reales.`;
      action.dataset.screen = view.route;
      action.textContent = view.button;
    }
  }
  details.append(title, description, action);
  return true;
}
