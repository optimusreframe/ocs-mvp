import './portal-public.css';
import { createPortalProductionClient } from './portal-production-client.js';
import {createPortalProductionReader,readPortalPageWithFreshScope} from './portal-production-reader.js';
import { createPortalPublicClaimWorkspace } from './portal-public-claim-workspace.js';
import { renderPublicPortal, updatePublicPortalBranding, updatePublicPortalLogo } from './portal-public-view.js';
import { createPortalPublicLogo } from './portal-public-logo.js';
import { createPortalPublicBranding } from './portal-public-branding.js';
import { applyPublicPortalBrandingTheme, clearPublicPortalBrandingTheme } from './agency-theme-styles.js';

export function mountPublicPortal(root) {
  let language = navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en';
  let failure = null;
  let privateState = { status: 'loading', page: null };
  let readAttempt = 0;
  let suspended = document.hidden;
  const downloads=new Set();
  function releaseDownload(url){if(downloads.delete(url))URL.revokeObjectURL(url);}
  let reader;
  let workspace;
  let brandingClient;
  let logoClient;
  const readBranding=()=>{if(brandingClient&&!suspended)void brandingClient.read();};
  const clearBranding=()=>{if(!brandingClient)logoClient?.clear();brandingClient?.clear();updatePublicPortalBranding(root,null);clearPublicPortalBrandingTheme();};
  const render = (focus = true) => {
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    const bookmark = !focus && active?.name ? { name: active.name, start: active.selectionStart, end: active.selectionEnd } : null;
    document.documentElement.lang = language;
    renderPublicPortal(root, { state: client.snapshot, language, error: failure, privateState, workspace: workspace?.snapshot, branding: brandingClient?.snapshot.branding, logo: logoClient?.snapshot.logo, actions, focus });
    if (bookmark) { const field = [...root.querySelectorAll('[name]')].find(el => el.name === bookmark.name); field?.focus({ preventScroll: true }); if (bookmark.start !== null && typeof field?.setSelectionRange === 'function') { try { field.setSelectionRange(bookmark.start, bookmark.end); } catch {} } }
  };
  const redact = () => { for(const url of downloads)releaseDownload(url);readAttempt += 1; reader?.invalidate(); workspace?.reset(); privateState = { status: suspended ? 'paused' : 'loading', page: null }; };
  const run = operation => {
    failure = null;
    const reject = error => { failure = error.status ?? true; if (client.snapshot.status !== 'disposed') render(); };
    try { Promise.resolve(operation()).catch(reject); } catch (error) { reject(error); }
  };
  const client = createPortalProductionClient({ onChange(state) {
    workspace?.forgetRecovery(); redact(); render();
    if(state.agencyId&&!brandingClient){
      logoClient=createPortalPublicLogo({agencyId:state.agencyId,onChange({logo}){updatePublicPortalLogo(root,brandingClient?.snapshot.branding?.version===logo?.version?logo:null);}});
      brandingClient=createPortalPublicBranding({agencyId:state.agencyId,onChange({branding}){
        logoClient.clear();
        updatePublicPortalBranding(root,branding);
        if(branding?.brandColor)applyPublicPortalBrandingTheme(branding.brandColor);else clearPublicPortalBrandingTheme();
        if(branding&&!suspended)void logoClient.read(branding.version);
      }});readBranding();
    }
    if (state.status === 'authenticated' && !suspended) void loadClaims();
  } });
  reader = createPortalProductionReader({ client, onClaimDenied: claimId => workspace?.forgetClaimRecovery(claimId) });
  function scopeLost(error){
    redact();render();if(client.snapshot.status!=='authenticated'||suspended)return;
    if(error?.status===401){run(()=>client.refreshSession());return;}
    if([403,404,409].includes(error?.status)){void loadClaims();return;}
    privateState={status:'error',page:null};render();
  }
  workspace = createPortalPublicClaimWorkspace({reader,onChange:()=>render(false),onDenied:scopeLost});
  async function loadClaims(cursor = null, { focusAfterRead = false } = {}) {
    if (client.snapshot.status !== 'authenticated' || suspended) return false;
    workspace.reset();
    const attempt = ++readAttempt;
    privateState = { status: 'loading', page: null }; failure = null; render(!focusAfterRead);
    try {
      const {page,cursor:visibleCursor}=await readPortalPageWithFreshScope(reader,cursor,()=>attempt===readAttempt&&!suspended);
      if (attempt !== readAttempt || suspended || !page) return false;
      privateState = { status: 'ready', page, cursor:visibleCursor }; render(!focusAfterRead);
      if(focusAfterRead&&attempt===readAttempt&&!suspended&&privateState.status==='ready')root.querySelector('[data-portal-claims-heading]')?.focus({preventScroll:true});
      return true;
    } catch (error) {
      if (attempt !== readAttempt || suspended) return false;
      reader.invalidate(); privateState = { status: 'error', page: null }; render(!focusAfterRead);
      if(focusAfterRead&&attempt===readAttempt&&!suspended)root.querySelector('[data-portal-claims-heading]')?.focus({preventScroll:true});
      if (error.status === 401) run(() => client.logout());
      return false;
    }
  }
  const actions = {
    logoError(url) { if(url&&logoClient?.snapshot.logo?.url===url)logoClient.clear(); },
    language(value) { language = value === 'es' ? 'es' : 'en'; void workspace.language(language); render(false); root.querySelector('[name="language"]')?.focus(); },
    credentials(input) { run(() => client.chooseChannels(input)); },
    channel(value) { run(() => client.sendCode(value)); },
    code(value) { run(() => client.verify(value)); },
    logout() { run(() => client.logout()); },
    refresh() { readBranding(); run(() => client.refreshSession()); },
    retry() { run(() => client.snapshot.agencyId ? client.refreshSession() : client.initialize()); },
    claims(cursor) { void loadClaims(cursor); },
    openClaim(claimId) { run(async () => { await workspace.open(claimId,language);if(workspace.snapshot.claimId===claimId)root.querySelector('[data-portal-claim-workspace]')?.focus({preventScroll:true}); }); },
    closeClaim() { void loadClaims(privateState.cursor??null); },
    showClaims() { void loadClaims(null,{focusAfterRead:true}); },
    claimPart(kind, cursor) { run(() => workspace.load(kind, cursor)); },
    requestDraft(input) { workspace.updateDraft(input); },
    submitRequest(input) { run(() => workspace.submit(input)); },
    startAnotherRequest() { workspace.startAnotherRequest(); },
    retryRequest() { run(() => workspace.retrySubmission()); },
    download(claimId, documentId, control) {
      control.disabled = true;
      run(async () => {
        try {
          await reader.download(claimId, documentId, {
            redact:scopeLost,
            download(blob, fileName) {
              const url = URL.createObjectURL(blob);downloads.add(url); const link = document.createElement('a');
              link.href = url; link.download = fileName; document.body.append(link); link.click(); link.remove();
              setTimeout(() => releaseDownload(url), 0);
            },
          });
        } finally { control.disabled = false; }
      });
    },
  };
  const resume = () => {
    if (document.hidden) { suspended = true; clearBranding(); redact(); render(); return; }
    const wasSuspended=suspended; suspended = false; if(wasSuspended)readBranding();
    if (client.snapshot.status === 'authenticated') run(() => client.refreshSession());
    else render();
  };
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('focus', resume);
  window.addEventListener('pagehide', () => { suspended = true; clearBranding(); redact(); render(false); });
  window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
  run(() => client.initialize());
}
