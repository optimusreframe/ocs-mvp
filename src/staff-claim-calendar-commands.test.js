import {applyPortalPreviewLanguage,loadPortalPreviewTranslations} from './portal-preview-i18n.js';
import {loadStaffCalendarSource} from './staff-calendar-source.js';
import test from'node:test';import assert from'node:assert/strict';
import {claimCalendarSetup,commandClaim} from'./staff-claim-calendar-command-test-fixture.js';
import {calWait,calDeferred} from'./staff-agency-calendar-test-fixture.js';
for(const kind of['edit','complete','cancel'])test('Claim durable '+kind+' mounts shared review and confirms exact Claim scope once',async t=>{
 const f=await claimCalendarSetup(t);assert.equal(f.holder.view().verified,true);assert.ok(f.button('command:'+kind));await f.click('command:'+kind);await calWait(()=>kind==='edit'?!!f.holder.view().draft&&!f.holder.view().busy:!!f.holder.view().review&&!f.holder.view().busy);
 if(kind==='edit'){const input=f.button('command:title');input.value='Synthetic Claim <b>edited</b>';input.events.input();f.all().find(n=>n.getAttribute('aria-label')==='Edit event').events.submit({preventDefault(){}});await calWait(()=>!!f.holder.view().review&&!f.holder.view().busy)}
 assert.equal(f.map.size,0);assert.equal(f.wire.some(v=>v[0]===kind),false);assert.match(f.text(),/America\/New_York/);await f.click('command:confirm');await calWait(()=>f.holder.view().message==='committed'&&!f.holder.view().busy);const write=f.wire.find(v=>v[0]===kind);assert.equal(write[1],commandClaim);assert.equal(write[3],1);assert.equal(f.wire.filter(v=>v[0]===kind).length,1);assert.equal(f.map.size,0);assert.equal(f.refresh,1);assert.equal(f.record.startsAt,'2026-10-31T04:00:00.654321Z');assert.equal(f.doc.activeElement.dataset.calFocus,'command:heading');
});
for(const kind of['edit','complete','cancel'])test('Claim '+kind+' lost ack reload resolves with lookup and no repeat',async t=>{
 const f=await claimCalendarSetup(t);await f.holder.commands.begin(kind,f.record);if(kind==='edit')await f.holder.commands.prepare();f.hooks.write=()=>{throw Object.assign(Error('Synthetic lost ack'),{status:502})};assert.equal(await f.holder.commands.confirm(),false);assert.equal(f.map.size,1);assert.equal(f.holder.view().pending,true);const next=f.recreate();await next.verify();f.context.renderStaffAuthGate();assert.equal(await next.commands.recover(),true);assert.equal(f.wire.filter(v=>v[0]===kind).length,1);assert.equal(f.map.size,0);assert.equal(f.record.version,2);
});
test('Claim command authorization loss at confirm retires review immediately and cannot be regranted implicitly',async t=>{
 const f=await claimCalendarSetup(t);await f.holder.commands.begin('complete',f.record);f.f.snapshot={...f.f.snapshot,capabilities:['claims.read','calendar.read','tasks.read']};assert.equal(await f.holder.commands.confirm(),false);assert.equal(f.holder.view().review,null);assert.equal(f.button('command:confirm'),undefined);assert.equal(f.map.size,0);assert.equal(f.wire.some(v=>v[0]==='complete'),false);f.f.snapshot={...f.f.snapshot,capabilities:['claims.read','calendar.read','calendar.write','tasks.read']};await f.holder.verify();assert.equal(f.holder.view().canBegin,false);assert.match(f.text(),/Reopen the Claim/);
});
test('Claim civil drift invalidates a reviewed edit before nonce',async t=>{
 const f=await claimCalendarSetup(t);await f.holder.commands.begin('edit',f.record);await f.holder.commands.prepare();f.f.civil={timeZone:'UTC',settingsVersion:2};assert.equal(await f.holder.commands.confirm(),false);assert.equal(f.holder.view().review,null);assert.equal(f.map.size,0);assert.equal(f.wire.some(v=>v[0]==='edit'),false);
});
test('Claim source and row command entrypoints both use the shared review instead of old callbacks',async t=>{
 const f=await claimCalendarSetup(t);await loadStaffCalendarSource(f.context,f.record.id);f.context.cancelStaffCalendarEvent=()=>{throw Error('must not reach legacy callback')};f.context.completeStaffCalendarReminder=()=>{throw Error('must not reach legacy callback')};f.context.renderStaffAuthGate();assert.equal(f.all().filter(n=>n.dataset.calFocus==='command:complete').length,2);await f.click('command:complete');await calWait(()=>!!f.holder.view().review&&!f.holder.view().busy);assert.equal(f.map.size,0);assert.equal(f.wire.some(v=>v[0]==='complete'),false);
});
test('Claim unknown result requires explicit fence and never resends original command',async t=>{
 const f=await claimCalendarSetup(t);await f.holder.commands.begin('cancel',f.record);f.hooks.lookup=()=>{throw Error('Synthetic before mutator')};await f.holder.commands.confirm();f.hooks.lookup=null;assert.equal(await f.holder.commands.recover(),false);assert.equal(f.holder.view().message,'unknown');assert.equal(await f.holder.commands.recover({cancel:true}),true);assert.equal(f.map.size,0);assert.equal(f.wire.some(v=>v[0]==='cancel'),false);
});
test('Claim pending marker cannot resolve against a different current Claim',async t=>{
 const f=await claimCalendarSetup(t);await f.holder.commands.begin('complete',f.record);f.hooks.write=()=>{throw Error('Synthetic lost')};await f.holder.commands.confirm();const raw=[...f.map.values()][0],key=[...f.map.keys()][0],marker=JSON.parse(raw);marker.claimId='62222222-2222-4222-8222-222222222222';f.map.set(key,JSON.stringify(marker));assert.equal(f.holder.view().foreignPending,true);assert.equal(f.holder.view().canRecover,false);assert.equal(await f.holder.commands.recover(),false);assert.equal(f.map.get(key),JSON.stringify(marker));
});
test('Claim context retirement during current singleton read publishes no late review',async t=>{
 const f=await claimCalendarSetup(t),entered=calDeferred(),held=calDeferred();f.hooks.source=async()=>{entered.resolve();await held.promise;return f.record};const begin=f.holder.commands.begin('complete',f.record);await entered.promise;f.retire();held.resolve();assert.equal(await begin,false);assert.equal(f.map.size,0);assert.equal(f.holder.view().review,null);
});
test('Claim creation and command review exclude each other without discarding unsent fields',async t=>{
 const f=await claimCalendarSetup(t);f.context.staffCalendarFormOpen=true;assert.equal(await f.holder.commands.begin('complete',f.record),false);f.context.staffCalendarFormOpen=false;await f.holder.commands.begin('complete',f.record);assert.equal(f.holder.blocksCreation(),true);f.context.renderStaffAuthGate();const oldCreate=f.all().find(n=>n.dataset.calendarFocusKey==='form:toggle');assert.equal(oldCreate.disabled,true);assert.equal(f.map.size,0);
});

test('Claim command focus and unsent field selection survive an unrelated full renderer replacement',async t=>{
 const f=await claimCalendarSetup(t);await f.click('command:edit');await calWait(()=>!!f.holder.view().draft&&!f.holder.view().busy);let input=f.button('command:title');input.value='Synthetic unsent Claim editor';input.events.input();input.focus();input.setSelectionRange(4,9);const finish=f.holder.beginRender();f.context.renderStaffAuthGate();assert.equal(finish(),true);input=f.button('command:title');assert.equal(f.doc.activeElement,input);assert.equal(input.value,'Synthetic unsent Claim editor');assert.equal(input.selectionStart,4);assert.equal(input.selectionEnd,9);assert.equal(f.map.size,0);
});

test('Claim command redraw preserves eligible range focus and review focus while range is blocked',async t=>{
 const f=await claimCalendarSetup(t);let input=f.all().find(n=>n.dataset.calendarFocusKey==='range:from');assert.ok(input&&!input.disabled);input.focus();let finish=f.holder.beginRender();f.context.renderStaffAuthGate();assert.equal(finish(),true);assert.equal(f.doc.activeElement.dataset.calendarFocusKey,'range:from');
 await f.holder.commands.begin('complete',f.record);input=f.all().find(n=>n.dataset.calendarFocusKey==='range:from');assert.equal(input.disabled,true);f.button('command:confirm').focus();finish=f.holder.beginRender();f.context.renderStaffAuthGate();assert.equal(finish(),true);assert.equal(f.doc.activeElement.dataset.calFocus,'command:confirm');
 await f.holder.commands.dismiss();input=f.all().find(n=>n.dataset.calendarFocusKey==='range:from');assert.equal(input.disabled,false);input.focus();finish=f.holder.beginRender();f.context.renderStaffAuthGate();assert.equal(finish(),true);assert.equal(f.doc.activeElement.dataset.calendarFocusKey,'range:from');assert.equal(f.map.size,0);
});

test('Claim review literal copy survives global EN ES translation without changing source fields',async t=>{
 await Promise.all([loadPortalPreviewTranslations('en'),loadPortalPreviewTranslations('es')]);const f=await claimCalendarSetup(t);f.record={...f.record,title:'Open',description:'No response recorded.',location:'Internal'};await f.holder.commands.begin('complete',f.record);for(const language of ['es','en']){f.doc.documentElement.lang=language;f.context.renderStaffAuthGate();applyPortalPreviewLanguage(f.container,language);const values=f.all().filter(n=>n.tagName==='dd').map(n=>n.textContent);assert.ok(values.includes('Open'));assert.ok(values.includes('No response recorded.'));assert.ok(values.includes('Internal'));assert.equal(f.map.size,0)}
});
