import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const portalView = await readFile(new URL('./portal-demo-access-view.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('./full-demo.css', import.meta.url), 'utf8');
const shell = await fullDemoShellHtml;
const apiSource = await readFile(new URL('../server/app.js', import.meta.url), 'utf8');
const challengeCleanup = await readFile(new URL('./portal-login-challenge-cleanup.js', import.meta.url), 'utf8');
const authTracker = await readFile(new URL('./portal-auth-request-tracker.js', import.meta.url), 'utf8');
const portalLogin = portalView.match(/export function renderDemoPortalAccess\(context\)\s*\{([\s\S]*)/)?.[1] ?? '';

test('portal login exposes both synthetic access methods with Spanish labels', () => {
  assert.match(portalLogin, /Número de claim \+ código postal/);
  assert.match(portalLogin, /Email o teléfono \+ código postal \+ apellido/);
  assert.match(portalLogin, /addField\('claimNumber','Número de claim'/);
  assert.match(portalLogin, /addField\('zipCode','Código postal'/);
  assert.match(portalLogin, /addField\('lastName','Apellido'/);
  assert.match(portalLogin, /\['Teléfono',credentials\.phone\]/);
  assert.doesNotMatch(portalLogin, /Claim number \+ ZIP code|addField\('zipCode','ZIP code'|addField\('lastName','Last name'/);
});

test('portal access screen loads only on its route and retries without stale navigation renders', () => {
  const loader = source.match(/function renderDemoPortalAccess\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(loader, /document\.querySelector\('\.screen\.active'\)\?\.id!=='portal'\)return/);
  assert.match(loader, /import\('\.\/portal-demo-access-view\.js'\)/);
  assert.match(loader, /portalDemoAccessViewRequest/);
  assert.match(loader, /state\.roleDemo===role/);
  assert.match(loader, /data-portal-demo-access-loading/);
  assert.match(loader, /No se pudo cargar el acceso del portal demo/);
  assert.match(loader, /Reintentar/);
});

test('portal view mutable login state writes through to its owning workspace', () => {
  for (const name of ['portalAuthBusy', 'portalDemoAuthenticated', 'portalDemoAvailableChannels', 'portalDemoDeliveryChannel', 'portalDemoFirstFactorBody', 'portalDemoLoginError', 'portalDemoLoginMethod', 'portalDemoPendingChallenge']) {
    assert.match(source, new RegExp(`get ${name}\\(\\)\\{return ${name}\\},set ${name}\\(value\\)\\{${name}=value\\}`));
    assert.match(portalLogin, new RegExp(`context\\.${name}`));
  }
});

test('portal production gate links to the isolated entry without promising availability', () => {
  assert.match(portalLogin, /link\.href='\/#portal'/);
  assert.match(portalLogin, /Open client portal/);
  assert.match(portalLogin, /Abrir portal de clientes/);
  assert.doesNotMatch(portalLogin, /no está configurado para producción/);
});

test('portal demo validates the first factor before showing API-returned verified channels', () => {
  assert.match(portalLogin, /import\.meta\.env\.DEV\?context\.portalDemoAvailableChannels/);
  assert.match(portalLogin, /const result=await localPortalLogin\(body,authOperation\);if\(result\.kind!=='channels'\)/);
  assert.match(portalLogin, /portalDemoAvailableChannels=result\.channels\.map/);
  assert.match(portalLogin, /Choose delivery channel · demo/);
  assert.match(portalLogin, /Choose a verified channel · demo/);
  assert.match(portalLogin, /Choose only a verified demo contact/);
  assert.match(portalLogin, /Verified email · \$\{item\.maskedAddress\} · demo/);
  assert.match(portalLogin, /Verified SMS · \$\{item\.maskedAddress\} · demo/);
  assert.match(portalLogin, /localPortalLogin\(\{\.\.\.context\.portalDemoFirstFactorBody,deliveryChannel\},authOperation\)/);
  assert.match(portalLogin, /Canal revalidado/);
  assert.match(source, /channelSelectionRequired===true&&result\.body\.synthetic===true&&result\.body\.externalServices===false/);
  assert.doesNotMatch(portalLogin, /challenge\.deliveryChannel\s*=/, 'the API creates the challenge only after revalidating the choice');
  assert.match(styles, /\.portal-demo-login-form select\{[^}]+min-height:44px/);
});

test('portal step-up can be cancelled and its pending challenge is revoked before restarting', () => {
  assert.match(portalLogin, /if\(context\.portalDemoPendingChallenge\)\{const cancel=document\.createElement\('button'\);[^}]*dataset\.portalDemoCancelChallenge/);
  assert.match(portalLogin, /await closeLocalPortalSession\(\);portal\.querySelector\('\.portal-demo-login input'\)\?\.focus\(\)/);
  assert.ok(apiSource.includes("const challengeToken=portalStepUpTokenFromHeader(request.headers.cookie);"));
  assert.ok(apiSource.includes("SELECT app_cancel_policyholder_portal_stepup_challenge($1)"));
  assert.match(apiSource, /app\.post\('\/v1\/auth\/portal\/logout'[\s\S]*?clearPortalStepUpChallengeCookie\(\)/);
});

test('the authenticated portal shows only approved claim Welcome content as an in-portal demo notice', () => {
  assert.match(source, /\/v1\/portal\/claims\/\$\{encodeURIComponent\(claim\.id\)\}\/welcome/);
  assert.match(source, /data-portal-welcome/);
  assert.match(source, /localPortalRequests\.welcome\.content/);
  const welcomeRoute = apiSource.match(/app\.get\('\/v1\/portal\/claims\/:claimId\/welcome'[\s\S]*?\n  \}\);/)?.[0] || '';
  assert.match(welcomeRoute, /status='approved'/);
  assert.match(welcomeRoute, /deliveryState:'available_in_portal'/);
  assert.match(welcomeRoute, /if\(!linked\|\|!visibility\.progress\)throw fail\(404,'Claim not found\.'\)/);
  assert.match(source, /No se envió email o SMS y ningún servicio externo fue contactado\./);
  assert.match(source, /welcome\.ctaLabel/);
  assert.match(source, /querySelector\('\[data-portal-request-claim\]'\)\?\.focus\(\)/);
  assert.doesNotMatch(source.match(/const content=document\.createElement\('p'\);content\.className='local-portal-welcome-content'[\s\S]{0,300}/)?.[0] || '', /innerHTML/);
});

test('portal login text and form controls retain contrast in the device dark theme', () => {
  assert.match(styles, /:root\[data-theme="dark"\] \.portal-demo-login\{[^}]*color:var\(--ink\)/);
  assert.match(styles, /:root\[data-theme="dark"\] \.portal-demo-login h1[^\n]*color:var\(--ink\)/);
  assert.match(styles, /:root\[data-theme="dark"\] \.portal-demo-login-intro[^\n]*color:var\(--muted\)/);
  assert.match(styles, /:root\[data-theme="dark"\] \.portal-demo-login-form input,:root\[data-theme="dark"\] \.portal-demo-login-form select\{[^}]*background:#11151b;color:var\(--ink\)/);
});

test('the global ES/EN toggle is handled outside the active screen and changes interface language', () => {
  assert.match(source, /const interfaceLanguageButton = event\.target\.closest\('\.topright button\.tinybtn'\);[\s\S]*?interfaceLanguageButton\.textContent\.trim\(\)[\s\S]*?changeDemoInterfaceLanguage\(state\.uiLanguage === 'es' \? 'en' : 'es'\)/);
  assert.doesNotMatch(source, /const button = event\.target\.closest\('\.screen\.active button'\);[\s\S]{0,250}interfaceLanguageButton/);
});

test('role option values stay stable when the language observer translates visible option labels', () => {
  const roleSelect = shell.match(/<select id="roleSwitcher"[\s\S]*?<\/select>/)?.[0] ?? '';
  for (const role of ['Adjuster', 'Assistant', 'Admin', 'Accounting', 'Customer', 'Mitigation', 'Superadmin']) {
    assert.match(roleSelect, new RegExp(`<option value="${role}">${role}<\\/option>`));
  }
});

test('portal authentication ignores late responses after logout or role change and revokes a late OTP session', () => {
  assert.match(source, /const portalAuthEpoch\s*=\s*createPortalAuthEpoch\(\)/);
  assert.match(portalLogin, /const authOperation=portalAuthEpoch\.begin\(\)/);
  assert.match(portalLogin, /!portalAuthEpoch\.isCurrent\(authOperation\)\|\|state\.roleDemo!=='Customer'/);
  assert.match(source, /async function localPortalVerifyStepUp\(code,operation\)[\s\S]*?if\(operation&&!portalAuthEpoch\.isCurrent\(operation\)\)[\s\S]*?\/v1\/auth\/portal\/logout/);
  assert.match(source, /async function restoreLocalPortalSession\(\)[\s\S]*?portalAuthEpoch\.isCurrent\(operation\)[\s\S]*?state\.roleDemo!=='Customer'/);
  assert.match(portalLogin, /portalAuthEpoch\.invalidate\(\);context\.portalAuthBusy=false;context\.portalDemoPendingChallenge=null/);
  assert.match(portalLogin, /portalAuthEpoch\.invalidate\(\);context\.portalAuthBusy=false;context\.portalDemoLoginMethod=/);
  assert.match(source, /async function changeDemoRole\(role(?:,\{notifyRoleListeners=false\}=\{\})?\)\{\s*if\(role===state\.roleDemo\)return;\s*if\(role!==state\.roleDemo\)\{portalAuthEpoch\.invalidate\(\);portalAuthBusy=false\}/);
  assert.match(source, /const runPortalLogout=createSharedAsyncOperation\(async \(\{expired=false\}=\{\}\)=>\{/);
  assert.match(source, /async function closeLocalPortalSession\(options=\{\}\)\{return runPortalLogout\(options\)\}/);
  assert.match(source, /portalDemoLogoutPending=true;portalDemoLogoutInProgress=true[\s\S]*?clearLocalDemoPortalRequestState\(\);renderLocalDemoPortalRequests\(\);renderDemoPortalAccess\(\);[\s\S]*?await localPortalApiRequest\('\/v1\/auth\/portal\/logout'/);
});

test('portal logout drains login and step-up requests before clearing shared challenge cookies', () => {
  assert.match(source, /async function localPortalLogin\(credentials,operation\)\{\s*return portalAuthRequestTracker\.run\(async\(\)=>\{/);
  assert.match(source, /async function localPortalVerifyStepUp\(code,operation\)\{\s*return portalAuthRequestTracker\.run\(async\(\)=>\{/);
  assert.match(source, /const runPortalLogout=createSharedAsyncOperation\(async \(\{expired=false\}=\{\}\)=>\{[\s\S]*?await portalAuthRequestTracker\.drain\(\);await localPortalApiRequest\('\/v1\/auth\/portal\/logout'/);
  assert.match(source, /async function changeDemoRole\(role(?:,\{notifyRoleListeners=false\}=\{\})?\)[\s\S]*?await closeLocalPortalSession\(\)[\s\S]*?applyDemoRole\(role(?:,\{notifyRoleListeners\})?\)/);
  assert.match(authTracker, /async drain\(\)\s*\{\s*while\s*\(pending\.size\)\s*await Promise\.allSettled\(\[\.\.\.pending\]\)/);
});

test('role changes join an in-flight logout and stay on Customer if revocation fails', () => {
  const transition = source.match(/async function changeDemoRole\(role(?:,\{notifyRoleListeners=false\}=\{\})?\)\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(source, /const runPortalLogout=createSharedAsyncOperation\(async \(\{expired=false\}=\{\}\)=>\{/);
  assert.match(source, /async function closeLocalPortalSession\(options=\{\}\)\{return runPortalLogout\(options\)\}/);
  assert.match(transition, /await closeLocalPortalSession\(\)\}catch\{toast\('No se pudo revocar la sesión del portal\. Reintenta antes de salir\.'\);return\}\s*\}\s*applyDemoRole\(role(?:,\{notifyRoleListeners\})?\)/);
});

test('portal login freezes controls during authentication and revokes a late synthetic OTP challenge', () => {
  assert.match(portalLogin, /button\.disabled=context\.portalAuthBusy;button\.dataset\.portalDemoLoginMethod/);
  assert.match(portalLogin, /back\.disabled=context\.portalAuthBusy;back\.dataset\.portalDemoLoginBack/);
  assert.match(portalLogin, /channel\.disabled=context\.portalAuthBusy\|\|!verifiedDeliveryChannels\.length/);
  assert.match(portalLogin, /input\.disabled=context\.portalAuthBusy/);
  assert.match(source, /async function localPortalLogin\(credentials,operation\)[\s\S]*?if\(operation&&!portalAuthEpoch\.isCurrent\(operation\)\)\{\s*await revokeStaleSyntheticPortalChallenge\(\{response:result\.body,revoke:\(\)=>localPortalApiRequest\('\/v1\/auth\/portal\/logout',\{method:'POST'\}\)\}\)/);
  assert.match(challengeCleanup, /response\?\.stepUpRequired\s*!==\s*true[\s\S]*?response\.synthetic\s*!==\s*true[\s\S]*?response\.externalServices\s*!==\s*false/);
});
