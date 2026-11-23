import { createHash, randomBytes } from 'node:crypto';

const COOKIE_NAME='__Host-ocs_portal_session';
const STEP_UP_COOKIE_NAME='__Host-ocs_portal_challenge';
const MAX_COOKIE_LENGTH=128;
const MAX_COOKIE_HEADER_LENGTH=8192;
export const POLICYHOLDER_PORTAL_SESSION_TTL_SECONDS=8*60*60;
export const POLICYHOLDER_PORTAL_STEP_UP_TTL_SECONDS=5*60;

export function createOpaquePortalSession({randomBytesFn=randomBytes}={}){
  const bytes=randomBytesFn(32);
  if(!Buffer.isBuffer(bytes)||bytes.length!==32)throw new Error('Secure random source unavailable.');
  const token=bytes.toString('base64url');
  return Object.freeze({token,tokenHash:createHash('sha256').update(token,'ascii').digest()});
}

export function portalSessionTokenFromHeader(cookieHeader){
  if(typeof cookieHeader!=='string'||cookieHeader.length>MAX_COOKIE_HEADER_LENGTH)return null;
  const prefix=`${COOKIE_NAME}=`;
  const matches=cookieHeader.split(';').map(value=>value.trim()).filter(value=>value.startsWith(prefix));
  if(matches.length!==1)return null;
  const token=matches[0].slice(prefix.length);
  return token.length<=MAX_COOKIE_LENGTH&&/^[A-Za-z0-9_-]{43}$/.test(token)?token:null;
}

export function hashPortalSessionToken(token){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;
  return createHash('sha256').update(token,'ascii').digest();
}

export function portalSessionCookie(token,maxAge=POLICYHOLDER_PORTAL_SESSION_TTL_SECONDS){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token)||!Number.isInteger(maxAge)||maxAge<0||maxAge>POLICYHOLDER_PORTAL_SESSION_TTL_SECONDS)throw new Error('Invalid portal session cookie value.');
  return `${COOKIE_NAME}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

export function clearPortalSessionCookie(){
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

export function portalStepUpTokenFromHeader(cookieHeader){
  if(typeof cookieHeader!=='string'||cookieHeader.length>MAX_COOKIE_HEADER_LENGTH)return null;
  const prefix=`${STEP_UP_COOKIE_NAME}=`;
  const matches=cookieHeader.split(';').map(value=>value.trim()).filter(value=>value.startsWith(prefix));
  if(matches.length!==1)return null;
  const token=matches[0].slice(prefix.length);
  return token.length<=MAX_COOKIE_LENGTH&&/^[A-Za-z0-9_-]{43}$/.test(token)?token:null;
}

export function portalStepUpChallengeCookie(token,maxAge=POLICYHOLDER_PORTAL_STEP_UP_TTL_SECONDS){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token)||!Number.isInteger(maxAge)||maxAge<0||maxAge>POLICYHOLDER_PORTAL_STEP_UP_TTL_SECONDS)throw new Error('Invalid portal step-up cookie value.');
  return `${STEP_UP_COOKIE_NAME}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

export function clearPortalStepUpChallengeCookie(){
  return `${STEP_UP_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}
