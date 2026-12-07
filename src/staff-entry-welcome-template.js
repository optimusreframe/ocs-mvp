import { readStaffWelcomeTemplate, saveStaffWelcomeTemplateEditor } from './staff-welcome-template-editor.js';
import { renderStaffWelcomeTemplate } from './staff-welcome-template-view.js';

const retryable = error => error?.status === 408 || error?.status === 429
  || !Number.isInteger(error?.status) || error.status >= 500;

export async function mountStaffEntryWelcomeTemplate({
  target,
  document: doc = target?.ownerDocument ?? globalThis.document,
  client,
  session,
  current,
  request,
  onSessionExpired = () => {},
  uiLanguage = 'es',
}) {
  const snapshot = session?.snapshot;
  const agency = snapshot?.selectedAgency;
  const identity = {
    agencyId: agency?.agencyId,
    membershipId: agency?.membershipId,
    role: agency?.role,
  };
  let disposed = false;
  const owns = () => {
    try {
      return !disposed && typeof current === 'function' && current()
        && session?.snapshot === snapshot
        && snapshot?.mode === 'workspace-unavailable'
        && snapshot.selectedAgency === agency
        && Object.entries(identity).every(([key, value]) => typeof value === 'string' && value && agency?.[key] === value);
    } catch {
      return false;
    }
  };
  if (!owns()) return null;
  if (!target || typeof target.replaceChildren !== 'function' || !client
    || typeof client.readCapabilitiesSnapshot !== 'function' || typeof request !== 'function') {
    throw new TypeError('The dedicated Welcome template needs a current Staff owner, client, and request function.');
  }

  const owner = {
    snapshot,
    agencyId: identity.agencyId,
    actorId: identity.membershipId,
    role: identity.role,
    demoRole: snapshot.selectedAgency.roleLabel ?? '',
    current: owns,
  };
  const state = {
    welcomeTemplate: null,
    welcomeCanWrite: false,
    welcomeLoading: false,
    welcomeSaving: false,
    welcomeRetry: null,
    welcomeConflict: false,
    welcomeConflictReady: false,
    welcomeError: '',
    message: '',
  };
  const scopedRequest = (path, options) => {
    if (!owns()) return Promise.reject(Object.assign(new Error('Welcome template owner changed.'), { status: 401 }));
    return request(path, options);
  };
  const render = () => {
    if (disposed) return;
    if (!owns()) {
      target.replaceChildren();
      return;
    }
    target.replaceChildren(renderStaffWelcomeTemplate({
      document: doc,
      state,
      owner,
      uiLanguage,
      save,
      refresh,
      render,
    }));
  };
  const onDenied = async error => {
    if (owns() && error?.status === 401) await onSessionExpired(error);
  };
  const refresh = () => readStaffWelcomeTemplate({
    state,
    owner,
    client,
    request: scopedRequest,
    render,
    onDenied,
  });
  const save = () => saveStaffWelcomeTemplateEditor({
    state,
    owner,
    client,
    request: scopedRequest,
    render,
    retryable,
    onDenied,
  });

  render();
  await refresh();
  if (!owns()) {
    disposed = true;
    target.replaceChildren();
    return null;
  }

  return Object.freeze({
    state,
    owner,
    current: owns,
    refresh,
    save,
    dispose() {
      if (disposed) return;
      disposed = true;
      state.welcomeTemplate = null;
      state.welcomeRetry = null;
      state.welcomeCanWrite = false;
      state.welcomeError = '';
      target.replaceChildren();
    },
  });
}
