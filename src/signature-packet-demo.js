export function signatureStatusFilterFromLabel(label) {
  const value = String(label || '').trim().toLowerCase();
  if (/^needs my action/.test(value)) return 'needs_action';
  if (/^waiting on signer/.test(value)) return 'waiting';
  if (/^completed/.test(value)) return 'completed';
  if (/^declined|expired/.test(value)) return 'closed';
  return 'all';
}

export function normalizeSignatureDemoStage(value) {
  return Number.isInteger(value) && value >= 0 && value <= 2 ? value : 0;
}

export function advanceSignatureDemoStage(value) {
  const stage = normalizeSignatureDemoStage(value);
  if (stage >= 2) return { stage, changed: false, nextSigner: null };
  const nextStage = stage + 1;
  return {
    stage: nextStage,
    changed: true,
    nextSigner: nextStage === 1 ? 'agency' : null,
  };
}

export function signatureDemoIntentSigner(value) {
  const stage = normalizeSignatureDemoStage(value);
  if (stage === 0) return { stage, signerKey: 'policyholder_2', signerDisplayName: 'Luis Gonzalez' };
  if (stage === 1) return { stage, signerKey: 'agency', signerDisplayName: 'Alex Parker' };
  return null;
}

export function validateSignatureDemoIntent({ stage, signerName, consent, language = 'es' } = {}) {
  const signer = signatureDemoIntentSigner(stage);
  const normalizedName = String(signerName ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
  const expectedName = signer?.signerDisplayName.toLocaleLowerCase('en-US') ?? '';
  const es = language !== 'en';
  if (!signer) return { valid: false, error: es ? 'Este paquete demo ya terminó.' : 'This demo packet is already complete.' };
  if (consent !== true) return { valid: false, error: es ? 'Confirma la intención ficticia para continuar.' : 'Confirm the simulated intent to continue.' };
  if (normalizedName !== expectedName) return { valid: false, error: es ? `Escribe el nombre demo mostrado: ${signer.signerDisplayName}.` : `Enter the displayed demo name: ${signer.signerDisplayName}.` };
  return { valid: true, stage: signer.stage, signerKey: signer.signerKey, signerDisplayName: signer.signerDisplayName };
}

export function appendSignatureDemoIntent({ currentStage, intent, intents = [], id, recordedAt } = {}) {
  const stage = normalizeSignatureDemoStage(currentStage);
  const signer = signatureDemoIntentSigner(stage);
  if (!signer || !intent?.valid || intent.stage !== stage || intent.signerKey !== signer.signerKey || !id || !recordedAt) return null;
  const records = Array.isArray(intents) ? intents.filter((item) => item?.mode === 'local_demo_intent') : [];
  if (records.some((item) => item.stage === stage && item.signerKey === signer.signerKey)) return null;
  const advanced = advanceSignatureDemoStage(stage);
  if (!advanced.changed) return null;
  const record = { id, stage, signerKey: signer.signerKey, mode: 'local_demo_intent', consent: true, recordedAt };
  return { stage: advanced.stage, intents: [...records, record].slice(-20), record };
}

export function migrateSignatureDemoState(state, persist = () => {}) {
  if (!state || state.signatureIntentSchemaVersion === 1) return false;
  state.signatureIntentSchemaVersion = 1;
  state.signaturePacketDemoStage = 0;
  state.signatureDemoIntentOpen = false;
  state.signatureDemoIntents = [];
  persist();
  return true;
}

function signatureDemoScopeSnapshot(state) {
  const intents = Array.isArray(state?.signatureDemoIntents)
    ? state.signatureDemoIntents.filter((item) => item?.mode === 'local_demo_intent' && Number.isInteger(item.stage) && typeof item.signerKey === 'string' && typeof item.recordedAt === 'string').slice(-20)
    : [];
  return {
    stage: normalizeSignatureDemoStage(state?.signaturePacketDemoStage),
    intentOpen: state?.signatureDemoIntentOpen === true,
    intents,
    reminderAt: typeof state?.signatureReminderAt === 'string' ? state.signatureReminderAt.slice(0, 64) : null,
  };
}

export function activateSignatureDemoScope(state, scopeKey, persist = () => {}) {
  if (!state || typeof state !== 'object') return false;
  const key = typeof scopeKey === 'string' && scopeKey.trim() ? scopeKey.trim().slice(0, 320) : 'demo|anonymous|unknown';
  const hadSchema = state.signatureIntentSchemaVersion === 1;
  const legacySnapshot = signatureDemoScopeSnapshot(state);
  migrateSignatureDemoState(state, () => {});
  state.signatureDemoScopes = state.signatureDemoScopes && typeof state.signatureDemoScopes === 'object' && !Array.isArray(state.signatureDemoScopes)
    ? state.signatureDemoScopes
    : {};
  const active = typeof state.signatureDemoActiveScope === 'string' ? state.signatureDemoActiveScope : '';
  if (active === key) return false;
  if (active) state.signatureDemoScopes[active] = signatureDemoScopeSnapshot(state);
  const snapshot = state.signatureDemoScopes[key];
  if (snapshot && typeof snapshot === 'object') {
    state.signaturePacketDemoStage = normalizeSignatureDemoStage(snapshot.stage);
    state.signatureDemoIntentOpen = snapshot.intentOpen === true;
    state.signatureDemoIntents = signatureDemoScopeSnapshot({ signatureDemoIntents: snapshot.intents }).intents;
    state.signatureReminderAt = typeof snapshot.reminderAt === 'string' ? snapshot.reminderAt.slice(0, 64) : null;
  } else if (!active) {
    if (!hadSchema) {
      state.signaturePacketDemoStage = legacySnapshot.stage;
      state.signatureDemoIntentOpen = legacySnapshot.intentOpen;
      state.signatureDemoIntents = legacySnapshot.intents;
      state.signatureReminderAt = legacySnapshot.reminderAt;
    }
    state.signatureDemoScopes[key] = signatureDemoScopeSnapshot(state);
  } else {
    state.signaturePacketDemoStage = 0;
    state.signatureDemoIntentOpen = false;
    state.signatureDemoIntents = [];
    state.signatureReminderAt = null;
    state.signatureDemoScopes[key] = signatureDemoScopeSnapshot(state);
  }
  state.signatureDemoActiveScope = key;
  const keys = Object.keys(state.signatureDemoScopes);
  for (const stale of keys.slice(0, Math.max(0, keys.length - 24))) delete state.signatureDemoScopes[stale];
  persist();
  return true;
}

export function commitSignatureDemoIntent({ state, screen, stage, intent, intents, id, recordedAt, language = 'es', save, render, toast, logActivity, scopeKey } = {}) {
  if (scopeKey !== undefined && scopeKey !== state?.signatureDemoActiveScope) return false;
  if (!screen?.isConnected || !screen.classList.contains('active') || stage !== normalizeSignatureDemoStage(state?.signaturePacketDemoStage)) return false;
  const recorded = appendSignatureDemoIntent({ currentStage: stage, intent, intents, id, recordedAt });
  if (!recorded) return false;
  state.signatureDemoIntents = recorded.intents;
  state.signaturePacketDemoStage = recorded.stage;
  state.signatureDemoIntentOpen = false;
  state.signatureReminderAt = null;
  const english = language === 'en';
  const activityLabel = english
    ? `${intent.signerDisplayName} confirmed a local demo intent · no legal signature`
    : `${intent.signerDisplayName} confirmó una intención demo local · no es firma legal`;
  logActivity('signature-demo-intent-recorded', activityLabel, 'SP-0449');
  save();
  render();
  toast(english
    ? 'Demo intent recorded locally · no legal signature was captured or sent.'
    : 'Intención ficticia registrada localmente · no se capturó ni envió una firma legal.');
  return true;
}

export function signatureDemoPacketProjection(value) {
  const stage = normalizeSignatureDemoStage(value);
  return {
    stage,
    secondPolicyholderIntentRecorded: stage >= 1,
    agencySignerIntentRecorded: stage >= 2,
    status: stage >= 2 ? 'Intenciones completas · demo no vinculante' : 'Esperando intención · demo',
    nextSigner: stage === 0 ? 'Luis Gonzalez' : stage === 1 ? 'Alex Parker' : null,
  };
}

export function signatureStatusCategory(status) {
  const value = String(status || '').trim().toLowerCase();
  if (/declined|expired|rechaz|vencid/.test(value)) return 'closed';
  if (/completed|completad|signed|firmad/.test(value)) return 'completed';
  if (/needs? my action|action required|review required|approval required|pending (?:review|approval|action)|requires? (?:review|approval|action)|borrador|draft|revisi[oó]n interna|requiere aprobaci[oó]n/.test(value)) return 'needs_action';
  if (/waiting|pending|sent|pendiente|esperando/.test(value)) return 'waiting';
  return 'other';
}

export function signaturePacketMatchesFilters(packet, { status = 'all', provider = 'all' } = {}) {
  const category = signatureStatusCategory(packet?.status);
  const statusMatches = status === 'all'
    || status === 'needs_action' && category === 'needs_action'
    || status === 'waiting' && category === 'waiting'
    || status === 'completed' && category === 'completed'
    || status === 'closed' && category === 'closed';
  const providerMatches = provider === 'all' || String(packet?.provider || '').toLowerCase().includes(String(provider).toLowerCase());
  return statusMatches && providerMatches;
}

export function signaturePacketCounts(packets) {
  const items = Array.from(packets || []);
  const count = (status) => items.filter((item) => signaturePacketMatchesFilters(item, { status })).length;
  return { all: items.length, needs_action: count('needs_action'), waiting: count('waiting'), completed: count('completed'), closed: count('closed') };
}

export function renderSignaturePacketRows({ state, save, render, toast, logActivity, makeId, now, translatePortalPreviewText, applySignaturePacketFilters, scopeKey } = {}) {
  const screen=document.getElementById('signatures');const body=screen?.querySelector('tbody');if(!screen||!body)return;
  activateSignatureDemoScope(state,scopeKey,save);
  screen.querySelector('[data-signature-module-status]')?.remove();
  let provider=screen.querySelector('.boardhead [data-signature-provider-filter]');
  if(!provider){
    const old=screen.querySelector('.boardhead button.filter');provider=document.createElement('select');provider.className='filter';provider.dataset.signatureProviderFilter='';provider.setAttribute('aria-label','Filtrar paquetes de firma por proveedor');
    for(const [value,label] of [['all','Todos los proveedores'],['OCS','OCS nativo · demo'],['DocuSign','DocuSign · sin conexión']]){const option=document.createElement('option');option.value=value;option.textContent=label;provider.append(option)}
    old?.replaceWith(provider);
  }
  provider.value=state.signatureProviderFilter||'all';
  body.querySelectorAll('[data-signature-local-row]').forEach(row=>row.remove());
  for(const item of state.signatures||[]){
    const row=document.createElement('tr');row.dataset.signatureLocalRow='';
    const packet=document.createElement('td');const packetTitle=document.createElement('span');packetTitle.textContent=`${item.title||translatePortalPreviewText('Demo signature packet',state.uiLanguage)} · ${String(item.id||'demo').slice(-6)}`;const open=document.createElement('button');open.type='button';open.className='btn sm ml';open.dataset.signatureOpen=item.id;open.textContent=translatePortalPreviewText('View details',state.uiLanguage);open.setAttribute('aria-label',`${translatePortalPreviewText('View details',state.uiLanguage)} · ${item.title||translatePortalPreviewText('Demo signature packet',state.uiLanguage)}`);packet.append(packetTitle,open);
    const claim=document.createElement('td');claim.textContent=item.relatedClaim&&item.relatedClaim!=='Agencia · sin claim'?`${item.relatedClaim} · ${state.uiLanguage==='es'?'cliente demo':'demo client'}`:translatePortalPreviewText('Agency · no claim',state.uiLanguage);
    const doc=document.createElement('td');doc.textContent=item.documentTitle||translatePortalPreviewText('No document associated · demo',state.uiLanguage);
    const signer=document.createElement('td');signer.textContent=`${item.signer||translatePortalPreviewText('No demo signer',state.uiLanguage)} · ${state.uiLanguage==='es'?'pendiente':'pending'}`;
    const source=document.createElement('td');source.textContent=translatePortalPreviewText(item.provider||'OCS nativo · demo',state.uiLanguage);
    const statusCell=document.createElement('td');const badge=document.createElement('span');badge.className='pill amber';badge.textContent=translatePortalPreviewText(item.status||'Draft local',state.uiLanguage);statusCell.append(badge);
    const updated=document.createElement('td');updated.textContent=`${state.uiLanguage==='es'?'Actualizado':'Updated'} ${new Date(item.updatedAt||item.createdAt||Date.now()).toLocaleDateString(state.uiLanguage==='es'?'es':'en')} · demo`;
    row.append(packet,claim,doc,signer,source,statusCell,updated);body.append(row);
  }
  const stage=normalizeSignatureDemoStage(state.signaturePacketDemoStage);state.signaturePacketDemoStage=stage;
  const projection=signatureDemoPacketProjection(stage);
  const demoIntents=Array.isArray(state.signatureDemoIntents)?state.signatureDemoIntents.filter(item=>item&&item.mode==='local_demo_intent'&&Number.isInteger(item.stage)&&typeof item.signerKey==='string'&&typeof item.recordedAt==='string'):[];
  const selectedLocalPacket=(state.signatures||[]).find(item=>item.id===state.signatureSelectedPacketId);
  if(selectedLocalPacket||screen.classList.contains('active')){
    void import('./signature-packet-detail-view.js').then(view=>{
      if(!screen.isConnected||!screen.classList.contains('active')||state.signatureDemoActiveScope!==scopeKey||stage!==normalizeSignatureDemoStage(state.signaturePacketDemoStage))return;
      const current=(state.signatures||[]).find(item=>item.id===state.signatureSelectedPacketId);
      view.renderSelectedSignatureDetail(screen,current,state.uiLanguage,translatePortalPreviewText);
      view.renderSignaturePacketState(screen,{stage,projection,demoIntents,reminderAt:state.signatureReminderAt,language:state.uiLanguage});
      const panel=screen.querySelector('.card.thirdcol');
      view.renderSignatureIntentCapture(panel,{stage,open:state.signatureDemoIntentOpen===true,intents:demoIntents,language:state.uiLanguage,validateIntent:validateSignatureDemoIntent,onCancel:()=>{if(state.signatureDemoActiveScope!==scopeKey)return;state.signatureDemoIntentOpen=false;render()},onSubmit:intent=>commitSignatureDemoIntent({state,screen,stage,intent,intents:demoIntents,id:makeId('SIGINTENT'),recordedAt:now(),language:state.uiLanguage,save,render,toast,logActivity,scopeKey})});
    }).catch(()=>toast('No se pudo cargar la vista de firma demo. Reintenta.'));
  }
  const staticRows=[...body.querySelectorAll('tr:not([data-signature-local-row])')];
  const records=[...staticRows.map(row=>({status:row.cells[5]?.innerText||'',provider:row.cells[4]?.innerText||''})),...(state.signatures||[]).map(item=>({status:item.status,provider:item.provider}))];
  const counts=signaturePacketCounts(records);
  for(const tab of screen.querySelectorAll('.boardhead .tabs .tab')){
    const label=tab.childNodes[0]?.textContent?.trim()||tab.textContent.trim();const key=signatureStatusFilterFromLabel(label);let count=tab.querySelector('.count');
    if(!count){count=document.createElement('span');count.className='count';tab.append(' ',count)}
    count.textContent=String(counts[key]||0);
  }
  applySignaturePacketFilters();
}
