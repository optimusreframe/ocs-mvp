import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const demo=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');
const appointment=await readFile(new URL('./portal-appointment.js',import.meta.url),'utf8');
const render=demo.match(/function renderPortalAppointmentState\(\)\s*\{([\s\S]*?)\n\}/)?.[1]??'';

test('Portal appointment logic is deferred until Portal navigation and remains accessible while loading',()=>{
  assert.doesNotMatch(demo,/import \{[^}]*createPortalAppointmentRecord[^}]*\} from '\.\/portal-appointment\.js'/);
  assert.match(demo,/function loadPortalAppointmentModule\(\)[\s\S]*?import\('\.\/portal-appointment\.js'\)/);
  assert.match(demo,/if\(document\.querySelector\('\.screen\.active'\)\?\.id==='portal'\)renderPortalAppointmentState\(\)/);
  assert.match(render,/if\(!portalAppointmentModule\)[\s\S]*?button\.disabled=true/);
  assert.match(render,/Loading local appointment actions/);
  assert.match(render,/Reintentar carga/);
  assert.match(render,/role',portalAppointmentModuleError\?'alert':'status'/);
});

test('portal appointment actions validate and persist only after their deferred module is available',()=>{
  assert.match(demo,/function openPortalRescheduleDialog\(\)[\s\S]*?loadPortalAppointmentModule\(\)\.then\(open\)/);
  assert.match(demo,/portalAppointmentModule\.createPortalAppointmentRecord\(\{id:makeId\('PORTAL'\),claimId,action:'confirm'/);
  assert.match(demo,/portalAppointmentModule\.createPortalAppointmentRecord\(\{id:makeId\('PORTAL'\),claimId:currentPortalClaimId\(\),action:'reschedule'/);
  assert.match(demo,/portalAppointmentModule\.renderPortalAppointmentState\(/);
  assert.match(appointment,/export function renderPortalAppointmentState/);
  assert.match(appointment,/export function openPortalRescheduleDialog/);
});
