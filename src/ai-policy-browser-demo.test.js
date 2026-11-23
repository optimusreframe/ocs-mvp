import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');

test('AI policy falls back to a local Admin demo only for transport and server failures', () => {
  assert.match(demo, /if\(!import\.meta\.env\.DEV\|\|state\.roleDemo!=='Admin'\)return;[\s\S]{0,1400}const unavailable=!error\.status\|\|\(error\.status>=500&&error\.status<=599\)/);
  assert.match(demo, /const policy=\{\.\.\.currentAiPolicySettings\(\),provider:'none',version:Number\(currentAiPolicySettings\(\)\.version\)\|\|1\};localAiPolicy\.mode='browser-demo';localAiPolicy\.policy=policy;state\.aiPolicySettings=policy/);
  assert.match(demo, /modo demo en localStorage · runtime IA apagado; ningún proveedor conectado/);
  assert.match(demo, /else\{localAiPolicy\.mode='';localAiPolicy\.error=error\.message\}/);
});

test('AI policy demo edits and version history stay in localStorage and keep providers disconnected', () => {
  assert.match(demo, /if\(localAiPolicy\.mode==='browser-demo'\)\{localAiPolicy\.history=Array\.isArray\(state\.aiPolicyHistory\)/);
  assert.match(demo, /if\(localAiPolicy\.mode==='browser-demo'\)\{const current=localAiPolicy\.policy;values\.provider='none'/);
  assert.match(demo, /state\.aiPolicyHistory=\[next,\{\.\.\.current/);
  assert.match(demo, /function aiPolicySettingsEqual\(left,right\)/);
  assert.match(demo, /const unchanged=aiPolicySettingsEqual\(values,current\)/);
  assert.match(demo, /Configuración guardada solo en localStorage · ningún proveedor conectado ni acción ejecutada\./);
  assert.match(demo, /if\(localAiPolicy\.mode==='browser-demo'\)\{const next=\{\.\.\.selected,version:Number\(localAiPolicy\.policy\.version\|\|0\)\+1/);
  assert.match(demo, /const locked=localAiPolicy\.loading\|\|!localAiPolicy\.policy;section\.querySelectorAll\('\[data-ai-policy-field\],\[data-ai-policy-group\]'\)/);
});

test('AI policy settings validate all numeric limits and alert ordering before persistence', () => {
  const start = demo.indexOf('async function saveAiPolicySettings(');
  const end = demo.indexOf('\nfunction ', start + 1);
  const saveFunction = demo.slice(start, end);
  assert.match(saveFunction, /if\(!reset\)\{section\.querySelectorAll\('\[data-ai-policy-field\]'\)[\s\S]{0,700}if\(!budget\?\.reportValidity\(\)\|\|!alert75\?\.reportValidity\(\)\|\|!alert90\?\.reportValidity\(\)\)return;if\(values\.alert75>=values\.alert90\)\{status\.textContent='La alerta crítica debe superar la primera alerta\.';alert90\.focus\(\);return\}/);
  assert.ok(saveFunction.indexOf("if(values.alert75>=values.alert90)") < saveFunction.indexOf("if(import.meta.env.DEV&&state.roleDemo==='Admin')"));
  assert.ok(saveFunction.indexOf("if(values.alert75>=values.alert90)") < saveFunction.indexOf('state.aiPolicySettings=values'));
});

test('browser-only AI policy mode disables provider selection and explains the runtime boundary', () => {
  const start = demo.indexOf('function renderAiPolicySettings(');
  const end = demo.indexOf('\nfunction ', start + 1);
  const renderFunction = demo.slice(start, end);
  assert.match(renderFunction, /const providerSelect=selectField\('provider','Proveedor · configuración local, sin conexión'/);
  assert.match(renderFunction, /if\(localAiPolicy\.mode==='browser-demo'\)\{providerSelect\.disabled=true;providerSelect\.value='none'/);
  assert.match(renderFunction, /el runtime queda fijado en “Sin proveedor conectado”/);
  assert.match(renderFunction, /No guarda credenciales, conecta proveedores ni ejecuta modelos/);
});
