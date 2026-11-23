import { preferredDemoLanguage } from './demo-language-preference.js';
import { applyOnboardingLanguage } from './onboarding-i18n.js';
import { applyDemoAgencyTheme } from './agency-theme-styles.js';
import { agencyPublicNameValidationMessage } from './agency-onboarding-validation.js';
import { hasStoredDemoAgency } from './demo-boot-policy.js';
import { bindSingleOpenNavigationGroups } from './sidebar-navigation.js';
import { createBootFocusManager } from './boot-focus.js';

bindSingleOpenNavigationGroups();

const STORAGE_KEY = 'ocs-full-demo-state-v1';
const appShell = document.querySelector('.shell');
const overlay = document.createElement('div');
overlay.className = 'app-boot-overlay';
overlay.setAttribute('role', 'status');
overlay.setAttribute('aria-live', 'polite');
overlay.setAttribute('aria-atomic', 'true');
const message = document.createElement('p');
message.className = 'app-boot-message';
message.textContent = 'Cargando OCS demo… · Loading OCS demo…';
const retry = document.createElement('button');
retry.type = 'button';
retry.className = 'btn primary';
retry.textContent = 'Reintentar · Retry';
retry.hidden = true;
overlay.append(message, retry);
document.body.append(overlay);
document.body.classList.add('app-booting');
const bootFocus = createBootFocusManager({document, shell: appShell, overlay});
bootFocus.park();
if (appShell) {
  appShell.inert = true;
  appShell.setAttribute('aria-hidden', 'true');
  appShell.setAttribute('aria-busy', 'true');
}

function preferredLanguage() {
  const deviceLanguages = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : navigator.language;
  try {
    return preferredDemoLanguage(window.localStorage, deviceLanguages, STORAGE_KEY);
  } catch {
    return preferredDemoLanguage(null, deviceLanguages);
  }
}

let loadAttempt = 0;
let applicationLoaded = false;
let pendingStartAction = null;
const selectedLanguage = preferredLanguage();
function hasStoredAgency() {
  try {
    return hasStoredDemoAgency(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    // Let the full application recover corrupt or inaccessible local state.
    return true;
  }
}

function setApplicationLoading(loading) {
  if (loading) {
    if (!overlay.isConnected) document.body.append(overlay);
    overlay.hidden = false;
    document.body.classList.add('app-booting');
    bootFocus.park();
    if (appShell) {
      appShell.inert = true;
      appShell.setAttribute('aria-hidden', 'true');
      appShell.setAttribute('aria-busy', 'true');
    }
    return;
  }
  overlay.remove();
  if (appShell) {
    // The authentication gate owns its own block after bootstrap finishes.
    appShell.inert = Boolean(document.querySelector('[data-staff-auth-gate]'));
    appShell.removeAttribute('aria-hidden');
    appShell.removeAttribute('aria-busy');
  }
  document.body.classList.remove('app-booting');
}

async function prepareFirstRunOnboarding() {
  applyOnboardingLanguage(document.getElementById('create-agency'), selectedLanguage);
  if (hasStoredAgency()) {
    await startApplication();
    return;
  }
  setApplicationLoading(false);
  document.body.classList.add('onboarding-mode');
  const agencyPublicName = document.getElementById('agencyPublic');
  agencyPublicName?.focus({ preventScroll: true });
}

async function startApplication() {
  if (applicationLoaded) {
    const action = pendingStartAction;
    pendingStartAction = null;
    action?.();
    return;
  }
  const attempt = ++loadAttempt;
  setApplicationLoading(true);
  retry.disabled = true;
  retry.hidden = true;
  message.textContent = 'Cargando OCS demo… · Loading OCS demo…';
  try {
    const { mountFullDemoScreens } = await import('./full-demo-screen-shell.js');
    if (!mountFullDemoScreens()) throw new Error('No se pudo montar el workspace de demo.');
    const loadedApp = await import('./full-demo.js');
    await loadedApp.fullDemoReady;
    if (attempt !== loadAttempt) return;
    applicationLoaded = true;
    setApplicationLoading(false);
    const action = pendingStartAction;
    pendingStartAction = null;
    action?.();
    requestAnimationFrame(() => bootFocus.restore());
  } catch {
    if (attempt !== loadAttempt) return;
    setApplicationLoading(true);
    message.textContent = 'No se pudo iniciar la demo local. · The local demo could not start.';
    retry.disabled = false;
    retry.hidden = false;
    retry.focus({ preventScroll: true });
  }
}

retry.addEventListener('click', () => void startApplication());

const agencyForm = document.getElementById('agencyForm');
const agencyPublicName = document.getElementById('agencyPublic');
agencyPublicName?.addEventListener('input', () => {
  agencyPublicName.setCustomValidity(agencyPublicNameValidationMessage(agencyPublicName.value));
});
agencyForm?.addEventListener('submit', (event) => {
  if (applicationLoaded) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  agencyPublicName?.setCustomValidity(agencyPublicNameValidationMessage(agencyPublicName.value));
  if (!agencyForm.reportValidity()) return;
  const submitter = event.submitter;
  pendingStartAction = () => agencyForm.requestSubmit(submitter || undefined);
  void startApplication();
}, true);

document.addEventListener('click', (event) => {
  if (applicationLoaded) return;
  const skip = event.target?.closest?.('[data-action="skip-onboarding"]');
  if (!skip) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  pendingStartAction = () => skip.click();
  void startApplication();
}, true);

const agencyLogo = document.getElementById('agencyLogo');
agencyLogo?.addEventListener('change', async () => {
  if (!agencyLogo.files?.[0] || agencyLogo.dataset.previewModuleMounted || agencyLogo.dataset.previewModuleLoading) return;
  agencyLogo.dataset.previewModuleLoading = 'true';
  const status = document.getElementById('agencyLogoStatus');
  try {
    const { mountOnboardingLogoPreview } = await import('./onboarding-logo-preview.js');
    if (!agencyLogo.isConnected) return;
    mountOnboardingLogoPreview({ input: agencyLogo, preview: document.getElementById('agencyLogoPreview'), status });
    agencyLogo.dataset.previewModuleMounted = 'true';
    delete agencyLogo.dataset.previewModuleLoading;
    agencyLogo.dispatchEvent(new Event('change'));
  } catch {
    delete agencyLogo.dataset.previewModuleLoading;
    if (status) status.textContent = 'No se pudo preparar la vista previa local del logo.';
  }
});

window.ocsSetLocalDemoBrandingColor = (color) => applyDemoAgencyTheme(color);

if (hasStoredAgency()) void startApplication();
else void prepareFirstRunOnboarding();
