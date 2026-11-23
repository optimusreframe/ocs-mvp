import { createContactChallengeKeyRing } from './contact-challenge-keyring.js';

export function copyAndValidateContactChallengeKeyRing(value) {
  if (!value || typeof value !== 'object' || typeof value.activeKeyId !== 'string'
    || !(value.keys instanceof Map) || !value.keys.has(value.activeKeyId)
    || value.keys.size < 1 || value.keys.size > 8) {
    throw new TypeError('Contact challenge key provider returned an invalid key ring.');
  }
  const keys = new Map();
  for (const [keyId, key] of value.keys) {
    if (!/^[A-Za-z0-9._-]{1,32}$/.test(keyId) || !Buffer.isBuffer(key) || key.length !== 32) {
      throw new TypeError('Contact challenge key provider returned an invalid key ring.');
    }
    keys.set(keyId, Buffer.from(key));
  }
  return Object.freeze({ activeKeyId: value.activeKeyId, keys });
}

/** Provider contract: loadKeyRing returns a parsed, versioned key ring and never logs or serializes key bytes. */
export async function loadContactChallengeKeyRing({ provider, runtime = process.env.OCS_RUNTIME } = {}) {
  if (runtime !== 'local-development') {
    throw new Error('Contact challenge key providers are disabled outside the local demo runtime.');
  }
  if (!provider || typeof provider.loadKeyRing !== 'function' || typeof provider.kind !== 'string'
    || !/^[a-z][a-z0-9-]{1,31}$/.test(provider.kind)) {
    throw new TypeError('Contact challenge key provider contract is invalid.');
  }
  let loaded;
  try {
    loaded = await provider.loadKeyRing(Object.freeze({ purpose: 'contact-challenge-hmac' }));
  } catch {
    throw new Error('Contact challenge key provider could not load the configured key ring.');
  }
  return copyAndValidateContactChallengeKeyRing(loaded);
}

/** Local-only environment adapter. No network, cloud SDK, or credential discovery is performed. */
export function createLocalEnvironmentContactChallengeKeyProvider({
  env = process.env,
  random,
} = {}) {
  return Object.freeze({
    kind: 'local-environment',
    async loadKeyRing() {
      return createContactChallengeKeyRing({
        serialized: env.OCS_CONTACT_CHALLENGE_HMAC_KEYRING,
        runtime: env.OCS_RUNTIME,
        ...(random ? { random } : {}),
      });
    },
  });
}
