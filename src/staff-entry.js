import { staffMembershipFetch } from './staff-membership-fetch.js';
import { createStaffAuthSession } from './staff-auth-session.js';
import { clearStaffLogin, rememberStaffLogin } from './staff-login-return.js';
import { hasStaffWorkflowManagement } from './staff-workflow-access.js';
import { readStaffCapabilitiesSnapshot } from './staff-capabilities.js';

const english = navigator.language?.toLowerCase().startsWith('en');
const t = (es, en) => english ? en : es;
document.documentElement.lang = english ? 'en' : 'es';
const title = document.querySelector('h1');
title.textContent = t('Personal de agencia', 'Agency staff');
document.title = 'OCS · ' + title.textContent;
const heading = document.querySelector('h2');
const status = document.querySelector('#status');
const workspace = document.querySelector('#workspace');
let session;
let generation = 0;
let signingOut = false;
let activeView;

function show(title, message) {
  activeView?.dispose();
  activeView = undefined;
  heading.textContent = title;
  status.textContent = message;
  workspace.replaceChildren();
}

function actions() {
  const group = document.createElement('div');
  group.className = 'actions';
  workspace.append(group);
  return (label, handle, primary = false) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (primary) button.className = 'primary';
    button.addEventListener('click', () => {
      if (!button.isConnected || !workspace.contains(button)) return;
      heading.focus();
      handle();
    });
    group.append(button);
    return button;
  };
}

const access = t('Acceso del personal', 'Staff access');
const verifying = t('Verificando la sesión…', 'Verifying your session…');
const retry = t('Volver a verificar', 'Verify again');
const logoutLabel = t('Cerrar sesión', 'Sign out');

async function inspect() {
  if (signingOut) return;
  const active = ++generation;
  show(access, verifying);
  try {
    session ??= createStaffAuthSession({ isDev: false, allowDemoFallback: false });
    await session.inspect();
    if (active === generation) await render();
  } catch {
    if (active !== generation) return;
    show(access, t('No se pudo verificar la sesión.', 'Your session could not be verified.'));
    actions()(retry, inspect);
  }
}

async function signOut() {
  signingOut = true;
  ++generation;
  show(access, t('Cerrando la sesión…', 'Signing out…'));
  try {
    await session.logout();
  } finally {
    signingOut = false;
    if (!document.hidden) await render();
  }
}

async function agencyClaimsClient(agency){
  const {createStaffClaimsWorkspace}=await import('./staff-claims-workspace.js');
  return createStaffClaimsWorkspace({agencyId:agency.agencyId,fetchImpl:staffMembershipFetch(fetch,agency.membershipId)});
}

function profileDetails(profile) {
  const list = document.createElement('dl');
  list.dataset.staffAgencyProfile = '';
  const fields = [
    [t('Agencia', 'Agency'), profile.displayName],
    [t('Razón social', 'Legal name'), profile.companyProfile.legalName],
    [t('Zona horaria', 'Time zone'), profile.timeZone],
    [t('Estados con licencia', 'Licensed states'), profile.companyProfile.licensedStates?.join(', ')],
  ];
  for (const [label, value] of fields) {
    if (!value) continue;
    const term = document.createElement('dt');
    const definition = document.createElement('dd');
    term.textContent = label;
    definition.textContent = value;
    list.append(term, definition);
  }
  workspace.append(list);
}

async function openPortfolio() {
  const owner = session.snapshot;
  if (!owner.selectedAgency || owner.mode !== 'workspace-unavailable') return;
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner && !document.hidden;
  const label = t('Cartera de expedientes', 'Claims portfolio');
  show(label, owner.selectedAgency.displayName);
  actions()(t('Volver al perfil', 'Back to profile'), inspect);
  try {
    const { mountStaffEntryPortfolio } = await import('./staff-entry-portfolio.js');
    if (current()) activeView = mountStaffEntryPortfolio({ workspace, session, current, t, onSessionExpired: inspect });
  } catch {
    if (current()) status.textContent = t('No se pudo abrir la cartera.', 'The portfolio could not be opened.');
  }
}

async function openReports() {
  const owner = session.snapshot;
  const agency = owner?.selectedAgency;
  if (!agency || owner.mode !== 'workspace-unavailable') return;
  const values = { agencyId: agency.agencyId, membershipId: agency.membershipId, role: agency.role };
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner
    && owner.selectedAgency === agency && Object.entries(values).every(([key, value]) => agency[key] === value)
    && !document.hidden;
  show(t('Reportes de expedientes', 'Claim reports'), agency.displayName);
  const back = actions()(t('Volver al perfil', 'Back to agency profile'), inspect);
  back.dataset.staffReportsBack = '';
  const host = document.createElement('div');
  host.dataset.staffReportsHost = '';
  workspace.append(host);
  try {
    const [{ createStaffReportsWorkspace }, client] = await Promise.all([
      import('./staff-reports-workspace.js'), agencyClaimsClient(agency),
    ]);
    if (!current()) return;
    const view = createStaffReportsWorkspace({
      document,
      client,
      getContext: () => session.snapshot,
      isActive: current,
      onAuthError: inspect,
      getStorage: () => window.sessionStorage,
    });
    view.mount(host);
    if (!current()) { view.dispose(); return; }
    activeView = view;
    view.focus();
  } catch (error) {
    if (!current()) return;
    if (error?.status === 401) { void inspect(); return; }
    status.textContent = t('No se pudieron abrir los reportes de expedientes.', 'Claim reports could not be opened.');
  }
}

async function openAgencyBranding() {
  const owner = session.snapshot, agency = owner.selectedAgency;
  if (!agency || owner.mode !== 'workspace-unavailable' || agency.role !== 'agency_admin') return;
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner && !document.hidden;
  show(t('Logo y marca del Portal', 'Portal logo and branding'), agency.displayName);
  const back = actions()(t('Volver al perfil', 'Back to agency profile'), async () => {
    await inspect();
    if (!document.hidden) workspace.querySelector('[data-staff-agency-branding-open]')?.focus();
  });
  back.dataset.staffAgencyBrandingBack = '';
  const host = document.createElement('div');
  host.dataset.staffAgencyBrandingHost = '';
  workspace.append(host);
  try {
    const [{createStaffAgencyBrandingAdmin}, {createStaffAgencyBrandingClient}, {createStaffClaimsWorkspace}] = await Promise.all([
      import('./staff-agency-branding-admin.js'), import('./staff-agency-branding-client.js'), import('./staff-claims-workspace.js'),
    ]);
    if (!current()) return;
    const scoped = staffMembershipFetch(fetch, agency.membershipId);
    const baseClient = createStaffClaimsWorkspace({agencyId:agency.agencyId, fetchImpl:scoped});
    const client = createStaffAgencyBrandingClient({getClient:()=>baseClient, getContext:()=>session.snapshot, isActive:current});
    const view = createStaffAgencyBrandingAdmin({
      client, getContext:()=>session.snapshot, isActive:current, onAuthError:()=>current()&&inspect(),
      editableFields:['displayName','brandColor'], includeLogo:true,
    });
    if (!current()) { view.dispose(); return; }
    activeView = view;
    view.mount(host);
  } catch (error) {
    if (!current()) return;
    status.textContent = error?.status === 401
      ? t('La sesión expiró. Verifica el acceso de nuevo.', 'The session expired. Verify access again.')
      : t('No se pudo abrir la configuración de marca.', 'Agency branding could not be opened.');
  }
}

async function openWelcomeApprovals() {
  const owner = session.snapshot;
  const agency = owner?.selectedAgency;
  if (!agency || owner.mode !== 'workspace-unavailable') return;
  const values = { agencyId: agency.agencyId, membershipId: agency.membershipId, role: agency.role };
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner && owner.selectedAgency === agency
    && Object.entries(values).every(([key, value]) => agency[key] === value) && !document.hidden;
  show(t('Revisión de bienvenida', 'Welcome review'), agency.displayName);
  const back = actions()(t('Volver al perfil de agencia', 'Back to agency profile'), async () => {
    await inspect();
    if (!document.hidden) workspace.querySelector('[data-staff-welcome-approvals-open]')?.focus();
  });
  back.dataset.staffWelcomeApprovalsBack = '';
  const host = document.createElement('div');
  host.dataset.staffWelcomeApprovalsHost = '';
  workspace.append(host);
  try {
    const [{ mountStaffEntryWelcomeApprovals }, client] = await Promise.all([
      import('./staff-entry-welcome-approvals.js'), agencyClaimsClient(agency),
    ]);
    if (!current()) { host.remove(); return; }
    const view = await mountStaffEntryWelcomeApprovals({
      target: host, client, session, current, onSessionExpired: inspect,
      query: '', status: 'draft',
    });
    if (!current()) { view?.dispose(); host.remove(); return; }
    activeView = view;
  } catch (error) {
    if (!current()) { host.remove(); return; }
    if (error?.status === 401) { void inspect(); return; }
    status.textContent = error?.status === 403
      ? t('La revisión de bienvenida no está autorizada para este acceso o expediente.', 'Welcome review is not authorized for this access or claim.')
      : t('No se pudo abrir la revisión de bienvenida.', 'Welcome review could not be opened.');
  }
}

async function openWelcomeTemplate() {
  const owner = session.snapshot;
  const agency = owner?.selectedAgency;
  if (!agency || owner.mode !== 'workspace-unavailable') return;
  const identity = { agencyId: agency.agencyId, membershipId: agency.membershipId, role: agency.role };
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner
    && owner.selectedAgency === agency
    && Object.entries(identity).every(([key, value]) => agency[key] === value)
    && !document.hidden;
  show(t('Plantilla de bienvenida · ES/EN', 'Welcome template · ES/EN'), agency.displayName);
  const back = actions()(t('Volver al perfil de agencia', 'Back to agency profile'), async () => {
    await inspect();
    if (!document.hidden) workspace.querySelector('[data-staff-welcome-template-open]')?.focus();
  });
  back.dataset.staffWelcomeTemplateBack = '';
  const host = document.createElement('div');
  host.dataset.staffWelcomeTemplateHost = '';
  workspace.append(host);
  try {
    const [{ mountStaffEntryWelcomeTemplate }, client] = await Promise.all([
      import('./staff-entry-welcome-template.js'), agencyClaimsClient(agency),
    ]);
    if (!current()) { host.remove(); return; }
    const membershipFetch = staffMembershipFetch(fetch, agency.membershipId);
    const request = (path, options = {}) => membershipFetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      ...options,
      headers: {
        ...Object.fromEntries(new Headers(options.headers)),
        accept: 'application/json',
        'x-ocs-agency-id': agency.agencyId,
      },
    });
    const view = await mountStaffEntryWelcomeTemplate({
      target: host,
      client,
      session,
      current,
      request,
      onSessionExpired: inspect,
      uiLanguage: english ? 'en' : 'es',
    });
    if (!current()) { view?.dispose(); host.remove(); return; }
    activeView = view;
  } catch (error) {
    if (!current()) { host.remove(); return; }
    if (error?.status === 401) { void inspect(); return; }
    status.textContent = error?.status === 403
      ? t('La plantilla de bienvenida no está autorizada para este acceso.', 'This access cannot read the Welcome template.')
      : t('No se pudo abrir la plantilla de bienvenida.', 'The Welcome template could not be opened.');
  }
}

async function openTemplateLibrary() {
  const owner = session.snapshot;
  const agency = owner.selectedAgency;
  if (!agency || owner.mode !== 'workspace-unavailable') return;
  const values = { agencyId: agency.agencyId, membershipId: agency.membershipId, role: agency.role };
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner && owner.selectedAgency === agency
    && Object.entries(values).every(([key, value]) => agency[key] === value) && !document.hidden;
  show(t('Plantillas documentales', 'Document templates'), t('Biblioteca de plantillas', 'Template library') + ' · ' + agency.displayName);
  const back = actions()(t('Volver al perfil', 'Back to profile'), inspect);
  back.dataset.staffTemplateLibraryBack = '';
  try {
    const [{ mountStaffEntryTemplateLibrary }, client] = await Promise.all([
      import('./staff-entry-template-library.js'), agencyClaimsClient(agency),
    ]);
    if (!current()) return;
    const view = await mountStaffEntryTemplateLibrary({
      target: workspace, client, session, current, onSessionExpired: inspect,
      getStorage: () => window.sessionStorage,
    });
    if (!current()) { view?.dispose(); return; }
    activeView = view;
  } catch (error) {
    if (!current()) return;
    if (error?.status === 401) { void inspect(); return; }
    status.textContent = t('No se pudo abrir la biblioteca de plantillas.', 'The template library could not be opened.');
  }
}

async function openCustomFieldsAdmin() {
  const owner = session.snapshot;
  const agency = owner?.selectedAgency;
  if (!agency || owner.mode !== 'workspace-unavailable' || agency.role !== 'agency_admin') return;
  const values = { agencyId: agency.agencyId, membershipId: agency.membershipId, role: agency.role };
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner && owner.selectedAgency === agency
    && Object.entries(values).every(([key, value]) => agency[key] === value) && !document.hidden;
  show(t('Administración de campos', 'Custom field administration'), agency.displayName);
  const back = actions()(t('Volver al perfil', 'Back to profile'), inspect);
  back.dataset.staffCustomFieldsAdminBack = '';
  const host = document.createElement('div');
  host.dataset.staffCustomFieldsAdminHost = '';
  workspace.append(host);
  try {
    const [{ mountStaffEntryCustomFieldsAdmin }, client] = await Promise.all([
      import('./staff-entry-custom-fields-admin.js'), agencyClaimsClient(agency),
    ]);
    if (!current()) { host.remove(); return; }
    const view = await mountStaffEntryCustomFieldsAdmin({
      target: host, client, session, current, onSessionExpired: inspect,
      getStorage: () => window.sessionStorage,
    });
    if (!current()) { view?.dispose(); host.remove(); return; }
    activeView = view;
  } catch (error) {
    if (!current()) { host.remove(); return; }
    if (error?.status === 401) { void inspect(); return; }
    status.textContent = error?.status === 403
      ? t('La administración de campos no está autorizada para tu acceso actual.', 'Your current access cannot administer custom fields.')
      : t('No se pudo abrir la administración de campos.', 'Custom field administration could not be opened.');
  }
}

async function openAccessPoliciesAdmin() {
  const owner = session.snapshot;
  const agency = owner?.selectedAgency;
  if (!agency || owner.mode !== 'workspace-unavailable' || agency.role !== 'agency_admin') return;
  const values = { agencyId: agency.agencyId, membershipId: agency.membershipId, role: agency.role };
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner && owner.selectedAgency === agency
    && Object.entries(values).every(([key, value]) => agency[key] === value) && !document.hidden;
  show(t('Alcance y visibilidad', 'Access scope and visibility'), agency.displayName);
  const back = actions()(t('Volver al perfil', 'Back to profile'), async () => {
    await inspect();
    document.querySelector('[data-staff-access-policies-open]')?.focus();
  });
  back.dataset.staffAccessPoliciesBack = '';
  const host = document.createElement('div');
  host.dataset.staffAccessPoliciesHost = '';
  workspace.append(host);
  try {
    const [{ mountStaffEntryAccessPoliciesAdmin }, client] = await Promise.all([
      import('./staff-entry-access-policies-admin.js'), agencyClaimsClient(agency),
    ]);
    if (!current()) { host.remove(); return; }
    const view = await mountStaffEntryAccessPoliciesAdmin({
      target: host, client, session, current, onSessionExpired: inspect, language: english ? 'en' : 'es',
    });
    if (!current()) { view?.dispose(); host.remove(); return; }
    activeView = view;
  } catch (error) {
    if (!current()) { host.remove(); return; }
    if (error?.status === 401) { void inspect(); return; }
    status.textContent = error?.status === 403
      ? t('La administración del alcance no está autorizada para tu acceso actual.', 'Your current access cannot administer access scope.')
      : t('No se pudo abrir Alcance y visibilidad.', 'Access scope and visibility could not be opened.');
  }
}

async function openRoleCapabilitiesAdmin() {
  const owner = session.snapshot;
  const agency = owner?.selectedAgency;
  if (!agency || owner.mode !== 'workspace-unavailable' || agency.role !== 'agency_admin') return;
  const values = { agencyId: agency.agencyId, membershipId: agency.membershipId, role: agency.role };
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner && owner.selectedAgency === agency
    && Object.entries(values).every(([key, value]) => agency[key] === value) && !document.hidden;
  show(t('Roles y permisos', 'Role permissions'), agency.displayName);
  const back = actions()(t('Volver al perfil', 'Back to profile'), async () => {
    await inspect();
    document.querySelector('[data-staff-role-capabilities-open]')?.focus();
  });
  back.dataset.staffRoleCapabilitiesBack = '';
  const host = document.createElement('div');
  host.dataset.staffRoleCapabilitiesHost = '';
  workspace.append(host);
  try {
    const [{ mountStaffEntryRoleCapabilitiesAdmin }, client] = await Promise.all([
      import('./staff-entry-role-capabilities-admin.js'), agencyClaimsClient(agency),
    ]);
    if (!current()) { host.remove(); return; }
    const view = await mountStaffEntryRoleCapabilitiesAdmin({
      target: host, client, session, current, onSessionExpired: inspect, language: english ? 'en' : 'es',
    });
    if (!current()) { view?.dispose(); host.remove(); return; }
    activeView = view;
  } catch (error) {
    if (!current()) { host.remove(); return; }
    if (error?.status === 401) { void inspect(); return; }
    status.textContent = error?.status === 403
      ? t('La administración de permisos no está autorizada para tu acceso actual.', 'Your current access cannot manage role permissions.')
      : t('No se pudieron abrir Roles y permisos.', 'Role permissions could not be opened.');
  }
}

async function openTeamAdmin() {
  const owner = session.snapshot;
  const agency = owner?.selectedAgency;
  if (!agency || owner.mode !== 'workspace-unavailable' || agency.role !== 'agency_admin') return;
  const values = { agencyId: agency.agencyId, membershipId: agency.membershipId, role: agency.role };
  const ticket = ++generation;
  const current = () => ticket === generation && session.snapshot === owner && owner.selectedAgency === agency
    && Object.entries(values).every(([key, value]) => agency[key] === value) && !document.hidden;
  show(t('Equipo y licencias', 'Team and licenses'), agency.displayName);
  const back = actions()(t('Volver al perfil', 'Back to profile'), inspect);
  back.dataset.staffTeamBack = '';
  const host = document.createElement('div');
  host.dataset.staffTeamHost = '';
  workspace.append(host);
  try {
    const [{ mountStaffEntryTeam }, client] = await Promise.all([
      import('./staff-entry-team.js'), agencyClaimsClient(agency),
    ]);
    if (!current()) { host.remove(); return; }
    const view = await mountStaffEntryTeam({
      target: host, client, session, current, onSessionExpired: inspect,
      getStorage: () => window.sessionStorage,
    });
    if (!current()) { view?.dispose(); host.remove(); return; }
    activeView = view;
  } catch (error) {
    if (!current()) { host.remove(); return; }
    if (error?.status === 401) { void inspect(); return; }
    status.textContent = error?.status === 403
      ? t('La gestión de Equipo no está autorizada para tu acceso actual.', 'Your current access cannot manage Team.')
      : t('No se pudo abrir Equipo.', 'Team could not be opened.');
  }
}

async function openWorkflowStudio(){
  const owner=session.snapshot,agency=owner.selectedAgency;
  if(!agency||owner.mode!=='workspace-unavailable')return;
  const ticket=++generation,current=()=>ticket===generation&&session.snapshot===owner&&!document.hidden;
  show(t('Configuración de workflows','Workflow configuration'),agency.displayName);
  const back=actions()(t('Volver al perfil','Back to profile'),inspect);
  back.dataset.staffWorkflowStudioBack='';
  try{
    const [{mountStaffEntryWorkflowStudio},client]=await Promise.all([
      import('./staff-entry-workflow-studio.js'),agencyClaimsClient(agency),
    ]);
    if(!current())return;
    const view=await mountStaffEntryWorkflowStudio({workspace,client,current,getContext:()=>session.snapshot,
      onSessionExpired:inspect,getStorage:()=>window.sessionStorage});
    if(!current()){view.dispose();return;}
    activeView=view;
  }catch(error){
    if(!current())return;
    if(error?.status===401){void inspect();return;}
    status.textContent=t('No se pudo abrir Workflow Studio.','Workflow Studio could not be opened.');
  }
}

async function openAgencyCalendar(initialEvent=null){
  const owner=session.snapshot,agency=owner.selectedAgency;
  if(!agency||owner.mode!=='workspace-unavailable')return;
  const ticket=++generation,current=()=>ticket===generation&&session.snapshot===owner&&!document.hidden;
  show(t('Calendario de agencia','Agency calendar'),agency.displayName);
  try{
    const [{mountStaffEntryCalendar},client]=await Promise.all([
      import('./staff-entry-calendar.js'),agencyClaimsClient(agency),
    ]);
    if(!current())return;
    const view=mountStaffEntryCalendar({target:workspace,client,current,getContext:()=>session.snapshot,onAuthError:inspect,
      getStorage:()=>window.sessionStorage,initialEventId:initialEvent?.recordId??null,initialClaimId:initialEvent?.claimId??null,
      onOpenTask:(id,proof)=>{if(current()&&proof())void openTaskInbox(null,id)},
      onBack:()=>{if(current())void inspect()},
    });
    if(!current()){view.dispose();return;}
    activeView=view;await view.ready;
  }catch(error){if(current()){if(error?.status===401)void inspect();else status.textContent=t('No se pudo abrir el calendario de agencia.','The agency calendar could not be opened.');}}
}

async function openPortalInbox(){
  const owner=session.snapshot,agency=owner.selectedAgency;
  if(!agency||owner.mode!=='workspace-unavailable')return;
  const ticket=++generation,current=()=>ticket===generation&&session.snapshot===owner&&!document.hidden;
  show(t('Solicitudes Portal','Portal requests'),agency.displayName);
  const back=actions()(t('Volver al perfil','Back to agency profile'),inspect);
  back.dataset.staffPortalInboxBack='';
  try{
    const [{mountStaffEntryPortalInbox},client]=await Promise.all([
      import('./staff-entry-portal-inbox.js'),agencyClaimsClient(agency),
    ]);
    if(!current())return;
    const view=mountStaffEntryPortalInbox({target:workspace,client,current,getContext:()=>session.snapshot,onSessionExpired:inspect,
      getStorage:()=>window.sessionStorage,onPendingChange:pending=>{if(current())back.disabled=pending;},
      onOpenTask:(id,proof)=>{if(current()&&proof())void openTaskInbox(null,id)},
    });
    if(!current()){view.dispose();return;}
    activeView=view;await view.ready;
  }catch(error){if(current()){if(error?.status===401)void inspect();else status.textContent=t('No se pudo abrir la bandeja de solicitudes Portal.','The Portal request inbox could not be opened.');}}
}

async function openHome(returnState=null){
  const owner=session.snapshot,agency=owner.selectedAgency;
  if(!agency||owner.mode!=='workspace-unavailable')return;
  const ticket=++generation,current=()=>ticket===generation&&session.snapshot===owner&&!document.hidden;
  show(t('Inicio','Home'),agency.displayName);
  actions()(t('Volver al perfil','Back to profile'),inspect);
  const cycle=new AbortController();
  try{
    const [{mountStaffEntryHome,homeScope},{createStaffClaimsWorkspace}]=await Promise.all([
      import('./staff-entry-home.js'),import('./staff-claims-workspace.js')]);
    if(!current())return;
    const scoped=staffMembershipFetch(fetch,agency.membershipId);
    const clientFor=signal=>createStaffClaimsWorkspace({agencyId:agency.agencyId,fetchImpl:(url,options)=>scoped(url,{...options,
      signal:AbortSignal.any([signal,AbortSignal.timeout(15000),...(options?.signal?[options.signal]:[])])})});
    const home=mountStaffEntryHome({workspace,client:clientFor(cycle.signal),current,getContext:()=>session.snapshot,onSessionExpired:inspect,returnState,
      onDestination:async(ref,stillSelected)=>{
        if(!current())return;
        const standalone=ref.claimId===null;
        const mount=standalone?(await import('./staff-entry-claim-tasks.js')).mountStaffEntryClaimTasks:
          (await import('./staff-entry-portfolio.js')).mountStaffEntryPortfolio;
        if(!current()||!stillSelected())return;
        const detailTicket=++generation,detailCurrent=()=>generation===detailTicket&&session.snapshot===owner&&!document.hidden;
        show(standalone?t('Tarea','Task'):t('Expediente','Claim'),agency.displayName);
        actions()(t('Volver a Inicio','Back to home'),()=>openHome(ref.returnState)).dataset.staffHomeReturn='';
        if(standalone){
          const reading=new AbortController(),panel=mount({target:workspace,client:clientFor(reading.signal),claimId:null,clientId:ref.clientId,
            standalone:true,initialTaskId:ref.taskId,role:agency.role,current:detailCurrent,getContext:()=>session.snapshot,t,onSessionExpired:inspect});
          activeView={dispose(){reading.abort();panel.dispose();}};
        }else activeView=mount({workspace,session,current:detailCurrent,t,onSessionExpired:inspect,
          homeReference:{...ref,authorized:caps=>homeScope(caps)===ref.scope,onSourceLost:()=>{if(detailCurrent())void openHome(ref.returnState);}}});
      }});
    activeView={dispose(){cycle.abort();home.dispose();}};
  }catch{cycle.abort();if(current())status.textContent=t('No se pudo abrir Inicio.','Home could not be opened.');}
}

async function openDirectory(initial=null){
  const owner=session.snapshot,agency=owner.selectedAgency;
  if(!agency||owner.mode!=='workspace-unavailable')return;
  const ticket=++generation,current=()=>ticket===generation&&session.snapshot===owner&&!document.hidden;
  show(t('Directorio de clientes','Client directory'),agency.displayName);
  actions()(t('Volver al perfil','Back to profile'),inspect);
  if(initial?.returnState)actions()(t('Volver a la bandeja','Back to task inbox'),()=>openTaskInbox(initial.returnState)).dataset.staffInboxReturn='';
  try{
    const [{mountStaffEntryDirectory},{createStaffClaimsWorkspace}]=await Promise.all([
      import('./staff-entry-client-directory.js'),import('./staff-claims-workspace.js')]);
    if(!current())return;
    const scoped=staffMembershipFetch(fetch,agency.membershipId);
    activeView=mountStaffEntryDirectory({workspace,current,initialClientId:initial?.id,initialTab:initial?'tasks':undefined,getContext:()=>session.snapshot,t,onSessionExpired:inspect,
      clientFor:signal=>createStaffClaimsWorkspace({agencyId:agency.agencyId,fetchImpl:(url,options)=>scoped(url,{...options,
        signal:AbortSignal.any([signal,AbortSignal.timeout(15000),...(options?.signal?[options.signal]:[])])})})});
  }catch{if(current())status.textContent=t('No se pudo abrir el directorio.','The directory could not be opened.');}
}

async function openTaskInbox(previous=null,initialTaskId=null){
  const owner=session.snapshot,agency=owner.selectedAgency;
  if(!agency||owner.mode!=='workspace-unavailable')return;
  const ticket=++generation,current=()=>generation===ticket&&session.snapshot===owner&&!document.hidden;
  show(t('Bandeja de tareas','Task inbox'),agency.displayName);
  actions()(t('Volver al perfil','Back to profile'),inspect);
  try{
    const {mountStaffEntryTaskInbox}=await import('./staff-entry-task-inbox.js');
    if(!current())return;
    const view=await mountStaffEntryTaskInbox({workspace,session,current,t,onSessionExpired:inspect,previous,initialTaskId,
      onParent:async ref=>{
        if(!current())return;
        if(ref.kind==='client'){void openDirectory(ref);return;}
        const {mountStaffEntryPortfolio}=await import('./staff-entry-portfolio.js');
        if(!current()||!ref.sourceCurrent())return;
        const claimTicket=++generation,claimCurrent=()=>generation===claimTicket&&session.snapshot===owner&&!document.hidden;
        show(t('Expediente','Claim'),agency.displayName);
        actions()(t('Volver a la bandeja','Back to task inbox'),()=>openTaskInbox(ref.returnState)).dataset.staffInboxReturn='';
        activeView=mountStaffEntryPortfolio({workspace,session,current:claimCurrent,t,onSessionExpired:inspect,
          homeReference:{claimId:ref.id,clientId:ref.clientId,authorized:c=>c.capabilities.includes('tasks.read')&&c.capabilities.includes('claims.read')}});
      }});
    if(!current()){view?.dispose();return;}
    activeView=view;await view.ready;
  }catch(e){if(current()){if(e.status===401)void inspect();else status.textContent=t('No se pudo consultar la bandeja.','The task inbox could not be loaded.');}}
}

const importViews = {
  history: async () => (await import('./staff-import-center-view.js')).createStaffImportCenterView,
  preview: async () => (await import('./staff-import-preview-view.js')).createStaffImportPreviewView,
  draft: async () => (await import('./staff-import-draft-view.js')).createStaffImportDraftView,
};

async function openImports(destination = 'history', proposal = null, returnToRecord = null) {
  const auth = session.snapshot;
  if (auth.mode !== 'workspace-unavailable' || auth.selectedAgency?.role !== 'agency_admin') return;
  let ticket = generation;
  const current = () => ticket === generation && session.snapshot === auth && !document.hidden;
  const importTitle = t('Centro de importación', 'Import center');
  try {
    const [{ createStaffClaimsWorkspace }, createView] = await Promise.all([
      import('./staff-claims-workspace.js'), importViews[destination](),
    ]);
    // The reviewed input belongs to the mounted preview until this handoff succeeds.
    if (!current() || (proposal && !proposal.current())) return;
    const sourceSnapshot = proposal ? { input: proposal.input, preview: proposal.preview } : null;
    proposal = null;
    ticket = ++generation;
    show(importTitle, auth.selectedAgency.displayName);
    activeView = createView({
      client: createStaffClaimsWorkspace({ agencyId: auth.selectedAgency.agencyId, fetchImpl: staffMembershipFetch(fetch, auth.selectedAgency.membershipId) }),
      getContext: () => session.snapshot,
      getStorage: () => window.sessionStorage,
      isActive: current,
      onAuthError: () => current() && inspect(),
      onOpenPreview: () => current() && openImports('preview'),
      onOpenDraft: () => current() && openImports('draft'),
      onOpenProposal: snapshot => current() && openImports('draft', snapshot),
      onOpenClaim: async (id,proof,reference) => {
        const {mountStaffEntryPortfolio}=await import('./staff-entry-portfolio.js');
        if(!current() || !proof() || reference.claimId!==id)return;
        // Retire the history before reading the summary, even if either read is held.
        const claimTicket=++generation;
        const claimCurrent=()=>claimTicket===generation && session.snapshot===auth && !document.hidden;
        show(t('Expediente vinculado','Linked claim'),auth.selectedAgency.displayName);
        const back=actions()(t('Volver al historial de importación','Back to import history'),
          ()=>claimCurrent() && openImports('history',null,reference));
        back.dataset.staffImportHistoryBack='';
        activeView=mountStaffEntryPortfolio({workspace,session,current:claimCurrent,t,onSessionExpired:inspect,importReference:reference});
      },
      sourceSnapshot,returnToRecord,
    });
    const add = actions();
    if (destination === 'history') add(t('Volver al perfil', 'Back to profile'), inspect);
    else add(t('Volver al historial de importación', 'Back to import history'), () => openImports());
    activeView.mount(workspace);
    activeView.focus();
  } catch {
    if (!current()) return;
    show(importTitle, t('No se pudo abrir el centro de importación.', 'The import center could not be opened.'));
    actions()(t('Volver al perfil', 'Back to profile'), inspect);
  }
}

async function render() {
  const active = ++generation;
  const { mode, agencies, selectedAgency } = session.snapshot;
  if (mode === 'workspace-unavailable' && selectedAgency) {
    const profileTitle = t('Perfil de agencia', 'Agency profile');
    show(profileTitle, t('Consultando el perfil…', 'Loading the profile…'));
    const result = await session.loadSelectedAgencyProfile();
    if (active !== generation) return;
    if (session.snapshot.mode !== mode || session.snapshot.selectedAgency !== selectedAgency) {
      // A 401 may re-inspect and replace the owner even if the agency ID matches.
      show(access, t('La sesión cambió. Verifica el acceso de nuevo.', 'Your session changed. Verify access again.'));
      actions()(retry, inspect);
      return;
    }
    const profileOwner=session.snapshot;
    const sameSelectedAgency=auth=>auth?.mode===mode&&auth.selectedAgency?.agencyId===selectedAgency.agencyId
      &&auth.selectedAgency?.membershipId===selectedAgency.membershipId&&auth.selectedAgency?.role===selectedAgency.role;
    if(!sameSelectedAgency(profileOwner))return;
    let workflowManage=false,portalInboxRead=false,calendarRead=false,customFieldsManage=false,roleCapabilitiesManage=false,teamManage=false,reportsRead=false,welcomeApprovalRead=false,welcomeTemplateRead=false,brandingManage=false;
    try{
      const scoped=staffMembershipFetch(fetch,selectedAgency.membershipId);
      const snapshot=await readStaffCapabilitiesSnapshot(scoped,selectedAgency.agencyId);
      if(active!==generation||session.snapshot!==profileOwner||!sameSelectedAgency(session.snapshot))return;
      workflowManage=hasStaffWorkflowManagement(snapshot,selectedAgency.role);
      portalInboxRead=snapshot.capabilities.includes('claims.read')&&snapshot.capabilities.includes('portal_requests.read');
      calendarRead=snapshot.capabilities.includes('calendar.read');
      reportsRead=snapshot.capabilities.includes('claims.read');
      welcomeTemplateRead=snapshot.role===selectedAgency.role&&snapshot.capabilities.includes('claims.read');
      welcomeApprovalRead=snapshot.role===selectedAgency.role&&snapshot.capabilities.includes('approvals.read')
        &&snapshot.capabilities.includes('claims.read');
      customFieldsManage=selectedAgency.role==='agency_admin'&&snapshot.role==='agency_admin'
        &&snapshot.capabilities.includes('agency.access.manage');
      roleCapabilitiesManage=selectedAgency.role==='agency_admin'&&snapshot.role==='agency_admin'
        &&snapshot.capabilities.includes('agency.access.manage');
      teamManage=customFieldsManage;
      brandingManage=selectedAgency.role==='agency_admin'&&snapshot.role==='agency_admin'
        &&snapshot.capabilities.includes('agency.access.manage');
    }catch(error){
      if(active!==generation||!sameSelectedAgency(session.snapshot))return;
      if(error?.status===401){void inspect();return;}
    }
    show(profileTitle, result.ok ? selectedAgency.roleLabel : result.unavailable
      ? t('Tu rol no permite consultar este perfil.', 'Your role cannot view this profile.')
      : t('No se pudo verificar el perfil.', 'The profile could not be verified.'));
    if (result.ok) profileDetails(result.agency);
    const add = actions();
    add(t('Inicio','Home'),openHome,true).dataset.staffHomeOpen='';
    add(t('Bandeja de tareas','Task inbox'),openTaskInbox).dataset.staffInboxOpen='';
    add(t('Directorio de clientes','Client directory'),openDirectory).dataset.staffDirectoryOpen='';
    add(t('Cartera de expedientes', 'Claims portfolio'), openPortfolio, true).dataset.staffPortfolioOpen = '';
    if(reportsRead)add(t('Reportes de expedientes','Claim reports'),openReports).dataset.staffReportsOpen='';
    if(welcomeTemplateRead)add(t('Plantilla de bienvenida · ES/EN','Welcome template · ES/EN'),openWelcomeTemplate).dataset.staffWelcomeTemplateOpen='';
    if(welcomeApprovalRead)add(t('Borradores de bienvenida','Welcome drafts'),openWelcomeApprovals).dataset.staffWelcomeApprovalsOpen='';
    if(brandingManage)add(t('Logo y marca del Portal','Portal logo and branding'),openAgencyBranding).dataset.staffAgencyBrandingOpen='';
    add(t('Plantillas documentales', 'Document templates'), openTemplateLibrary).dataset.staffTemplateLibraryOpen = '';
    if(customFieldsManage)add(t('Administración de campos','Custom field administration'),openCustomFieldsAdmin).dataset.staffCustomFieldsAdminOpen='';
    if(roleCapabilitiesManage)add(t('Roles y permisos','Role permissions'),openRoleCapabilitiesAdmin).dataset.staffRoleCapabilitiesOpen='';
    if(customFieldsManage)add(t('Alcance y visibilidad','Access scope and visibility'),openAccessPoliciesAdmin).dataset.staffAccessPoliciesOpen='';
    if(teamManage)add(t('Equipo y licencias','Team and licenses'),openTeamAdmin).dataset.staffTeamOpen='';
    if(portalInboxRead)add(t('Solicitudes Portal','Portal requests'),openPortalInbox).dataset.staffPortalInboxOpen='';
    if(calendarRead)add(t('Calendario de agencia','Agency calendar'),()=>openAgencyCalendar()).dataset.staffAgencyCalendarOpen='';
    if(workflowManage)add(t('Workflow Studio','Workflow Studio'),openWorkflowStudio).dataset.staffWorkflowStudioOpen='';
    if (selectedAgency.role === 'agency_admin') {
      add(t('Centro de importación', 'Import center'), openImports).dataset.staffImportOpen = '';
    }
    add(retry, inspect);
    if (agencies.length > 1) add(t('Cambiar agencia', 'Change agency'), () => {
      if (session.changeAgency()) void render();
    });
    add(logoutLabel, signOut);
    return;
  }
  if (mode === 'agency-selection-required') {
    show(t('Seleccionar agencia', 'Select an agency'), t('Elige una de tus agencias asignadas.', 'Choose one of your assigned agencies.'));
    const add = actions();
    for (const agency of agencies) add(agency.displayName, () => {
      if (session.selectAgency(agency.agencyId)) void render();
    });
    return;
  }
  if (mode === 'login-required') {
    show(access, t('Inicia sesión con la cuenta de tu organización.', 'Sign in with your organization account.'));
    actions()(t('Iniciar sesión', 'Sign in'), () => {
      try {
        rememberStaffLogin(window);
        session.startLogin();
      } catch {
        show(access, t('No se pudo iniciar la sesión.', 'Sign-in could not be started.'));
        actions()(retry, inspect);
      }
    }, true);
    return;
  }
  if (mode === 'no-agencies') {
    show(access, t('Tu cuenta no tiene una agencia asignada.', 'Your account has no assigned agency.'));
    const add = actions();
    add(retry, inspect);
    add(logoutLabel, signOut);
    return;
  }
  show(access, t('No se pudo verificar el acceso del personal.', 'Staff access could not be verified.'));
  actions()(retry, inspect);
}

function retire() {
  ++generation;
  show(access, verifying);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) retire();
  else void inspect();
});
window.addEventListener('pagehide', retire);
window.addEventListener('pageshow', event => { if (event.persisted) void inspect(); });
clearStaffLogin(window);
void inspect();
