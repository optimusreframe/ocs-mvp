import { assertLocalApiPath } from './local-api-path.js';
import { createPortalRequestAttemptStore } from './portal-request-attempt.js';
import { validatePortalWelcome, validatePortalRequest, validatePortalClaimCollection, validatePortalRequestInput } from './portal-public-claim-contract.js';
import { resolvePortalRequestCategoryState } from './portal-request-category-policy.js';

export function createPortalPublicClaimWorkspace({ reader, origin = globalThis.location?.origin, fetchImpl = globalThis.fetch, onChange = () => {}, onDenied = () => {}, createKey } = {}) {
  if (new URL(origin).origin !== origin || new URL(origin).protocol !== 'https:') throw new Error('Invalid Portal origin.');
  const attempts = createPortalRequestAttemptStore({ ...(createKey ? { createKey } : {}) });
  // Only a transient scope failure can leave a recovery record. These records
  // stay in this tab and are cleared when the Portal session changes.
  const recovery = new Map();
  let generation = 0; let scope = null; let controller = null; let pending = null;
  const empty = () => ({ claimId: null, language: 'es', welcome: { status: 'hidden' }, requests: { status: 'hidden' }, appointments: { status: 'hidden' }, submission: { status: 'idle' }, draft: { category: '', title: '', body: '' } });
  let state = empty();
  const emit = () => { try { onChange(); } catch { /* Rendering cannot change the outcome of a server mutation. */ } };
  const current = (token, expected) => generation === token && expected === scope && reader.claimScopeIsCurrent(expected);
  const reset = () => { generation += 1; controller?.abort(); controller = null; scope = null; pending = null; attempts.clear(); state = empty(); };
  async function request(path, body, key) {
    const url = new URL(assertLocalApiPath(path, origin), origin).href;
    let response;
    try {
      response = await fetchImpl(url, { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        ...(body ? { headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) } : { signal: controller?.signal }) });
    } catch { throw new Error('Portal claim transport failed.'); }
    if (response.redirected || response.url && response.url !== url) throw new Error('Invalid Portal claim response.');
    if (response.status !== (body ? 201 : 200)) throw Object.assign(new Error('Portal claim request rejected.'), { status: response.status });
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) throw new Error('Invalid Portal claim response.');
    return response.json();
  }
  function denied(token, expected, failure) {
    if (!current(token, expected) || (!failure.claimScopeUnverified&&![401, 403, 404].includes(failure.status))) return false;
    if (failure.status === 401) recovery.clear();
    else if ([403, 404].includes(failure.status)) recovery.delete(expected.claimId);
    else if (pending?.dispatched) {
      recovery.set(expected.claimId, { agencyId: expected.agencyId, sessionGeneration: expected.sessionGeneration, attempt: pending });
    }
    reset(); onDenied(failure); emit(); return true;
  }
  async function load(kind, cursor = null) {
    if (!['welcome', 'requests', 'appointments'].includes(kind)) throw new Error('Invalid Portal claim section.');
    const expected = scope; const token = generation;
    if (!expected || !current(token, expected) || state[kind]?.status === 'hidden') return;
    if (cursor !== null && (typeof cursor !== 'string' || !cursor.length || cursor.length > 500 || /[\u0000-\u001f\u007f]/.test(cursor))) throw new Error('Invalid Portal cursor.');
    const partToken = (state[kind].token ?? 0) + 1;
    state = { ...state, [kind]: { status: 'loading', token: partToken, cursor } }; emit();
    const suffix = kind === 'welcome' ? `?language=${state.language}` : cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
    try {
      const response = await request(`/v1/portal/claims/${expected.claimId}/${kind}${suffix}`);
      const data = kind === 'welcome' ? validatePortalWelcome(response) : validatePortalClaimCollection(response, kind, expected.claimId, expected.visibility);
      if (!current(token, expected) || state[kind].token !== partToken) return;
      if(!await reader.verifyClaimScope(expected)||!current(token,expected)||state[kind].token!==partToken)return;
      state = { ...state, [kind]: { status: 'ready', data, token: partToken, cursor } }; emit();
    } catch (failure) {
      if (!current(token, expected) || state[kind].token !== partToken || denied(token, expected, failure)) return;
      state = { ...state, [kind]: { status: 'error', token: partToken } }; emit();
    }
  }
  async function send(retry = false, input) {
    const expected = scope; const token = generation;
    if (!expected || !current(token, expected) || state.requests.status === 'hidden' || state.submission.status === 'sending'
      || state.submission.recovered === true || (retry ? state.submission.status !== 'uncertain' : state.submission.status === 'uncertain')) throw new Error('Invalid Portal request state.');
    const payload = validatePortalRequestInput(retry ? pending.payload : input, expected.visibility);
    if (!retry) pending = { payload, key: attempts.get(expected.claimId, payload) };
    const key = pending.key;
    state = { ...state, draft: { ...payload }, submission: { status: 'sending' } }; emit();
    try {
      if(!await reader.verifyClaimScope(expected)||!current(token,expected))return;
      pending.dispatched = true;
      const body = validatePortalRequest(await request(`/v1/portal/claims/${expected.claimId}/requests`, payload, key), expected.claimId, expected.visibility);
      if (body.category !== payload.category || body.title !== payload.title || body.body !== payload.body) throw new Error('Invalid Portal created request.');
      if (!current(token, expected)) return;
      // The validated 201 is a receipt. Its contents need no further replay.
      pending = { dispatched: true, acknowledged: true };
      if(!await reader.verifyClaimScope(expected)||!current(token,expected))return;
      recovery.delete(expected.claimId);
      pending = null; attempts.clear(); state = { ...state, draft: { category: payload.category, title: '', body: '' }, submission: { status: 'sent' } }; emit();
      await load('requests');
    } catch (failure) {
      if (!current(token, expected) || denied(token, expected, failure)) return;
      const rejected = !retry && [400, 422, 429].includes(failure.status);
      if (rejected) { pending = null; attempts.clear(); }
      state = { ...state, submission: { status: rejected ? 'rejected' : 'uncertain' } }; emit();
    }
  }
  return Object.freeze({
    get snapshot() { return state; },
    reset,
    forgetRecovery() { recovery.clear(); },
    forgetClaimRecovery(claimId) { recovery.delete(claimId); },
    startAnotherRequest() {
      if (!scope || !current(generation, scope) || !state.submission.recovered) return;
      recovery.delete(scope.claimId);
      state = { ...state, submission: { status: 'idle' } }; emit();
    },
    async open(claimId, language = 'es') {
      const next = reader.captureClaimScope(claimId);
      if (!next) throw new Error('Claim unavailable.');
      reset(); scope = next; controller = new AbortController();
      const token=generation;emit();
      try{if(!await reader.verifyClaimScope(next)||!current(token,next))return;}
      catch(error){if(current(token,next))denied(token,next,error);return;}
      const visibility = next.visibility;
      let submission = { status: 'idle' };
      const saved = recovery.get(claimId);
      if (saved && saved.sessionGeneration === next.sessionGeneration && saved.agencyId === next.agencyId && visibility.requests) {
        if (saved.attempt.acknowledged) submission = { status: 'sent', recovered: true };
        else if (resolvePortalRequestCategoryState(visibility).enabledCategories.includes(saved.attempt.payload.category)) {
          pending = saved.attempt;
          submission = { status: 'uncertain' };
        }
      }

      state = { ...empty(), claimId, submission, language: language === 'en' ? 'en' : 'es',
        draft: { category: resolvePortalRequestCategoryState(visibility).selectedCategory, title: '', body: '' },
        welcome: { status: visibility.progress ? 'idle' : 'hidden' }, requests: { status: visibility.requests ? 'idle' : 'hidden' }, appointments: { status: visibility.appointments ? 'idle' : 'hidden' } }; emit();
      await Promise.all(['welcome', 'requests', 'appointments'].map(kind => load(kind)));
    },
    async language(value) {
      if (!scope) return;
      state = { ...state, language: value === 'en' ? 'en' : 'es' }; emit();
      await load('welcome');
    },
    updateDraft(input) {
      if (!scope || !current(generation, scope) || state.submission.recovered || ['sending', 'uncertain'].includes(state.submission.status)) return;
      const { category, title, body } = input;
      if (typeof title !== 'string' || title.length > 160 || typeof body !== 'string' || body.length > 3000 || !resolvePortalRequestCategoryState(scope.visibility).enabledCategories.includes(category)) return;
      state = { ...state, draft: { category, title, body } };
    },
    load,
    submit: input => send(false, input),
    retrySubmission: () => send(true),
  });
}
