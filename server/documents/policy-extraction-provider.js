import { createHash } from 'node:crypto';
import { fail } from '../../packages/ocs-domain/src/errors.js';
import { validatePolicyExtractionCandidates } from '../../packages/ocs-domain/src/policy-extraction.js';

const supportedMediaTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const supportedProviders = new Set(['openai', 'anthropic']);
const sha256Pattern = /^[a-f0-9]{64}$/;
const modelPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/;
const usageFields = ['inputTokens','cachedInputTokens','cacheWriteTokens','outputTokens'];

export function createPolicyExtractionProvider({ provider = 'none', model = 'none', version = 'none', extract = null, timeoutMs = 45_000 } = {}) {
  if (typeof provider !== 'string' || (provider !== 'none' && !supportedProviders.has(provider))) throw new TypeError('Policy extraction provider is invalid.');
  if (typeof model !== 'string' || !modelPattern.test(model)) throw new TypeError('Policy extraction model is invalid.');
  if (typeof version !== 'string' || !modelPattern.test(version)) throw new TypeError('Policy extraction version is invalid.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) throw new TypeError('Policy extraction timeout is outside the accepted range.');
  if (provider === 'none') {
    if (extract !== null) throw new TypeError('A disabled policy extraction provider cannot include an adapter.');
    return Object.freeze({ provider, model, version, timeoutMs, enabled: false, extract: null });
  }
  if (model === 'none' || version === 'none') throw new TypeError('An enabled policy extraction provider requires explicit model and version identifiers.');
  if (typeof extract !== 'function') throw new TypeError('An enabled policy extraction provider requires a server adapter.');
  return Object.freeze({ provider, model, version, timeoutMs, enabled: true, extract });
}

/** Invoke a configured server adapter with verified document bytes only. This function never selects or loads a provider. */
export async function extractPolicyCandidates({ provider, sourceDocument, bytes, signal: externalSignal }) {
  if (!provider?.enabled || typeof provider.extract !== 'function') fail('PRECONDITION_FAILED', 'Policy extraction is unavailable until a provider is approved and configured.', 503);
  if (!sourceDocument || sourceDocument.documentType !== 'policy_source' || sourceDocument.classification !== 'internal' || sourceDocument.visibility !== 'internal' || sourceDocument.status !== 'available_internal' || sourceDocument.scanStatus !== 'clean' || !supportedMediaTypes.has(sourceDocument.mediaType) || !sha256Pattern.test(sourceDocument.contentSha256 ?? '')) {
    fail('PRECONDITION_FAILED', 'Policy extraction requires an internal policy document with verified clean content.', 409);
  }
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > 10 * 1024 * 1024 || !Number.isSafeInteger(sourceDocument.byteSize) || bytes.byteLength !== sourceDocument.byteSize) {
    fail('PRECONDITION_FAILED', 'Policy document bytes are unavailable or outside the accepted size.', 409);
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== sourceDocument.contentSha256) fail('PRECONDITION_FAILED', 'Policy document content changed after verification.', 409);

  const controller = new AbortController();
  const providerBytes = Buffer.from(bytes);
  let timeout;
  let removeAbortListener = () => {};
  try {
    if (externalSignal?.aborted) fail('PRECONDITION_FAILED', 'Policy extraction was interrupted; no candidate draft was created.', 503);
    if (externalSignal && typeof externalSignal.addEventListener !== 'function') throw new TypeError('Policy extraction signal is invalid.');
    const externalAbort = externalSignal ? new Promise((_, reject) => {
      const abort = () => {
        controller.abort();
        reject(new Error('policy_extraction_aborted'));
      };
      externalSignal.addEventListener('abort', abort, { once: true });
      removeAbortListener = () => externalSignal.removeEventListener('abort', abort);
    }) : new Promise(() => {});
    const result = await Promise.race([
      Promise.resolve().then(() => provider.extract({ bytes: providerBytes, mediaType: sourceDocument.mediaType, signal: controller.signal })),
      new Promise((_, reject) => { timeout = setTimeout(() => { controller.abort(); reject(new Error('policy_extraction_timeout')); }, provider.timeoutMs); }),
      externalAbort,
    ]);
    if (!result || typeof result !== 'object' || Array.isArray(result) || Object.keys(result).some((key) => !['candidates','usage'].includes(key))) fail('VALIDATION_ERROR', 'Policy extraction returned an unsupported response.');
    let usage;
    if (Object.hasOwn(result,'usage')) {
      if (!result.usage || typeof result.usage !== 'object' || Array.isArray(result.usage)
        || Object.keys(result.usage).some((key) => !usageFields.includes(key))) fail('VALIDATION_ERROR', 'Policy extraction returned invalid usage metadata.');
      usage = Object.fromEntries(usageFields.map((key) => {
        const value=result.usage[key]??0;
        if(!Number.isSafeInteger(value)||value<0||value>1_000_000_000)fail('VALIDATION_ERROR','Policy extraction returned invalid usage metadata.');
        return [key,value];
      }));
      if(usageFields.every(key=>usage[key]===0))fail('VALIDATION_ERROR','Policy extraction returned empty usage metadata.');
    }
    const candidates = validatePolicyExtractionCandidates(result.candidates);
    if (!Object.keys(candidates).length) fail('VALIDATION_ERROR', 'Policy extraction returned no supported candidate fields.');
    return Object.freeze({ provider: provider.provider, model: provider.model, version: provider.version, candidates, ...(usage?{usage:Object.freeze(usage)}:{}) });
  } catch (error) {
    if (error?.code && ['VALIDATION_ERROR', 'PRECONDITION_FAILED'].includes(error.code)) throw error;
    if (error?.message === 'policy_extraction_timeout') fail('PRECONDITION_FAILED', 'Policy extraction timed out; no candidate draft was created.', 503);
    if (error?.message === 'policy_extraction_aborted') fail('PRECONDITION_FAILED', 'Policy extraction was interrupted; no candidate draft was created.', 503);
    fail('PRECONDITION_FAILED', 'Policy extraction provider failed; no candidate draft was created.', 503);
  } finally {
    clearTimeout(timeout);
    removeAbortListener();
    providerBytes.fill(0);
  }
}
