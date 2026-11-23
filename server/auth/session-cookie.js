import { createHash, randomBytes } from 'node:crypto';

const COOKIE_NAME = '__Host-ocs_session';
const COOKIE_PATH = '/';
const MAX_SESSION_COOKIE_LENGTH = 128;
const MAX_COOKIE_HEADER_LENGTH = 8192;
export const STAFF_SESSION_TTL_SECONDS = 8 * 60 * 60;
export const STAFF_PLATFORM_AUTH_MAX_AGE_SECONDS = 5 * 60;

export function createOpaqueSessionToken({ randomBytesFn = randomBytes } = {}) {
  const tokenBytes = randomBytesFn(32);
  if (!Buffer.isBuffer(tokenBytes) || tokenBytes.length !== 32) throw new Error('Secure random source unavailable.');
  const token = tokenBytes.toString('base64url');
  return Object.freeze({ token, tokenHash: createHash('sha256').update(token, 'ascii').digest() });
}

export function sessionCookie(token, maxAge = STAFF_SESSION_TTL_SECONDS) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) || !Number.isInteger(maxAge) || maxAge < 0 || maxAge > STAFF_SESSION_TTL_SECONDS) throw new Error('Invalid session cookie value.');
  return `${COOKIE_NAME}=${token}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function sessionTokenFromHeader(cookieHeader) {
  if (typeof cookieHeader !== 'string' || cookieHeader.length > MAX_COOKIE_HEADER_LENGTH) return null;
  const matches = cookieHeader.split(';').map((item) => item.trim()).filter((item) => item.startsWith(`${COOKIE_NAME}=`));
  if (matches.length !== 1) return null;
  const token = matches[0].slice(COOKIE_NAME.length + 1);
  return token.length <= MAX_SESSION_COOKIE_LENGTH && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=${COOKIE_PATH}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}
