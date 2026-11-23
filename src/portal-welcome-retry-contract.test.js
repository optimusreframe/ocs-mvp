import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const bodyOf = (start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(from, -1, `missing ${start}`);
  assert.notEqual(to, -1, `missing ${end}`);
  return source.slice(from, to);
};

test('Welcome retry reloads only the selected claim notice and fences stale context', () => {
  const retry = bodyOf('async function retryLocalPortalWelcome()', 'async function loadLocalDemoPortalRequests(');
  assert.match(retry, /!portalDemoAuthenticated\|\|state\.roleDemo!==\x27Customer\x27\|\|localPortalRequests\.loading\|\|localPortalRequests\.welcomeLoading\|\|!localPortalRequests\.claimId/);
  assert.match(retry, /const claimId=localPortalRequests\.claimId;const language=currentPortalLanguage\(\);const languageScope=currentPortalLanguageScope\(\)/);
  assert.match(retry, /const requestToken=\+\+localPortalRequests\.welcomeRequestToken/);
  assert.match(retry, /sessionGeneration:portalAuthEpoch\.snapshot\(\),agencyId:currentPortalAgencyId\(\),role:state\.roleDemo,authenticated:portalDemoAuthenticated/);
  assert.match(retry, /requestToken===localPortalRequests\.welcomeRequestToken&&claimId===localPortalRequests\.claimId&&languageScope===currentPortalLanguageScope\(\)&&isCurrentSession\(\)/);
  assert.match(retry, /portalSessionIdentityIsCurrent\(sessionScope,currentSessionScope\(\)\)/);
  assert.match(retry, /\/v1\/portal\/claims\/\$\{encodeURIComponent\(claimId\)\}\/welcome\?language=/);
  assert.doesNotMatch(retry, /loadLocalDemoPortalRequests\(/);
  assert.match(retry, /\[401,403,404\]\.includes\(error\.status\).*redactLocalPortalAfterDeniedRead\(\x27claims\x27,error\)/s);
  assert.match(retry, /language!==desiredLanguage\)void retryLocalPortalWelcome\(\)/);
  assert.match(retry, /finally\{\s*if\(requestToken===localPortalRequests\.welcomeRequestToken\)/);
  assert.match(retry, /if\(!isCurrentSession\(\)&&sessionScope\.requestToken===localPortalRequests\.requestToken\)\{clearLocalDemoPortalRequestState\(\)/);
  assert.match(retry, /localPortalRequests\.welcomeLoading=false;renderLocalDemoPortalRequests\(\)/);
});

test('Portal Welcome retry control has its own loading state and action', () => {
  assert.match(source, /retry\.addEventListener\(\x27click\x27,\(\)=>void retryLocalPortalWelcome\(\)\);retry\.disabled=localPortalRequests\.welcomeLoading/);
  assert.match(source, /\(localPortalRequests\.loading\|\|localPortalRequests\.welcomeLoading\)&&!localPortalRequests\.welcome/);
  assert.match(source, /welcomeRequestToken:\d/);
  assert.match(source, /localPortalRequests\.welcomeRequestToken\+\+;localPortalRequests\.welcomeLoading=false/);
});

test('approved Welcome explains a Spanish fallback in the active interface language', async () => {
  const translations = await readFile(new URL('./portal-preview-i18n.js', import.meta.url), 'utf8');
  assert.match(source, /notice\.textContent=localPortalRequests\.welcome\.languageFallback\?translatePortalPreviewText\('Esta agencia aún no ha configurado el texto español; se muestra la versión inglesa\.',state\.uiLanguage\)/);
  assert.doesNotMatch(source, /welcome\.languageFallback&&state\.portalLanguage===\x27es\x27/);
  assert.ok(translations.includes("['Esta agencia aún no ha configurado el texto español; se muestra la versión inglesa.', 'This agency has not configured Spanish text yet; the English version is shown.']"));
});

test('Portal explains when the agency has hidden progress notices', () => {
  assert.match(source, /if\(localPortalRequests\.visibility\?\.progress===false\)\{const hidden=document\.createElement\(\x27p\x27\);[^}]*La agencia no muestra avisos de progreso para este claim\.[^}]*welcomeMount\.append\(hidden\)\}\s*else if/);
});
