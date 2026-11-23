import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import { createVonageJwtAuthorizationProvider } from './vonage-jwt-authorization-provider.js';

const applicationId = '44444444-4444-4444-8444-444444444444';
const jti = '55555555-5555-4555-8555-555555555555';

test('Vonage authorization mints a short-lived RS256 application JWT locally', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const provider = createVonageJwtAuthorizationProvider({
    applicationId,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    now: () => 1_800_000_000,
    newJti: () => jti,
  });
  const authorization = provider.getAuthorizationHeader();
  assert.match(authorization, /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const token = authorization.slice('Bearer '.length);
  const [headerPart, payloadPart, signaturePart] = token.split('.');
  const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  assert.deepEqual(header, { alg: 'RS256', typ: 'JWT' });
  assert.deepEqual(payload, { application_id: applicationId, iat: 1_800_000_000, exp: 1_800_000_060, jti });
  assert.equal(verify('RSA-SHA256', Buffer.from(`${headerPart}.${payloadPart}`), publicKey, Buffer.from(signaturePart, 'base64url')), true);
  provider.clear();
  assert.throws(() => provider.getAuthorizationHeader(), /configuration is invalid/);
});

test('Vonage JWT provider rejects malformed or weak application keys', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const weakPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.throws(() => createVonageJwtAuthorizationProvider({ applicationId: 'bad', privateKeyPem: weakPem }), /configuration is invalid/);
  const { privateKey: validPrivateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.throws(() => createVonageJwtAuthorizationProvider({ applicationId, privateKeyPem: 'not-a-private-key' }), /configuration is invalid/);
  const provider = createVonageJwtAuthorizationProvider({
    applicationId, privateKeyPem: validPrivateKey.export({ type: 'pkcs8', format: 'pem' }), now: () => -1,
  });
  assert.throws(() => provider.getAuthorizationHeader(), /configuration is invalid/);
});
