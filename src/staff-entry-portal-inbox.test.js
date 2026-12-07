import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryPortalInbox} from './staff-entry-portal-inbox.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared} from './staff-shared-view-dom-fixture.js';

const agency='11111111-1111-4111-8111-111111111111',member='71111111-1111-4111-8111-111111111111';
const claim='61111111-1111-4111-8111-111111111111',request='93333333-3333-4333-8333-333333333333',otherRequest='a2222222-2222-4222-8222-222222222222',eventId='a1111111-1111-4111-8111-111111111111';
function fixture(){
  const doc=sourceDocument('es'),target=doc.createElement('main');doc.body.append(target);
  const owner={mode:'workspace-unavailable',selectedAgency:{agencyId:agency,membershipId:member,role:'adjuster'}};
  const accessPolicy={clientScope:'agency_wide',claimScope:'agency_wide',taskScope:'agency_wide',clientContactVisibility:'visible',mortgageVisibility:'visible',documentAccess:'all',noteAccess:'all'};
  const firstRow={id:otherRequest,claimId:claim,policyholderId:'95555555-5555-4555-8555-555555555555',category:'general',title:'Synthetic first-page request',body:'Please call back.',response:'',status:'new',version:1,createdAt:'2026-11-12T12:00:00Z',updatedAt:'2026-11-12T12:00:00Z'};
  let requestRow={id:request,claimId:claim,policyholderId:'95555555-5555-4555-8555-555555555555',category:'appointment',title:'Synthetic appointment request',body:'Please schedule a call.',response:'',status:'in_review',version:2,createdAt:'2026-11-13T12:00:00Z',updatedAt:'2026-11-13T12:00:00Z'};
  let event=null;const calls=[],caps=['claims.read','portal_requests.read','portal_requests.write','calendar.read','calendar.write'];
  const calendar={context:async()=>({timeZone:'America/New_York',settingsVersion:1}),events:async()=>({items:event?[event]:[],nextCursor:null}),tasks:async()=>({items:[],nextCursor:null}),reminders:async()=>({items:[],nextCursor:null,asOf:'2026-12-06T12:00:00.000000Z'}),event:async id=>{assert.equal(id,eventId);return event}};
  const client={
    async readCapabilitiesSnapshot(){return{role:'adjuster',capabilities:[...caps],accessPolicy,accessPolicyVersion:1}},
    async list(){return{items:[{id:claim,clientName:'Synthetic client'}],nextCursor:null}},
    async read(id){return{id,clientId:'62222222-2222-4222-8222-222222222222'}},
    async readPortalRequests(_claim,{status='all',cursor=null}={}){const rows=cursor?[requestRow]:[firstRow],items=rows.filter(item=>status==='all'||item.status===status);return{items,nextCursor:cursor?null:'synthetic-page-2'}},
    async readPortalRequest(_claim,id){assert.equal(id,request);return requestRow},
    async schedulePortalRequest(_claim,id,_version,fields){calls.push(['schedule',id,fields]);assert.equal(id,request);requestRow={...requestRow,status:'answered',response:'Scheduled for June 16.',version:3,updatedAt:'2030-06-16T12:00:00Z'};event={id:eventId,claimId:claim,title:fields.title,description:fields.description,eventType:'appointment',startsAt:fields.startsAt,endsAt:fields.endsAt,location:fields.location,assigneeMembershipId:null,status:'scheduled',version:1,createdAt:'2030-06-16T12:00:00Z',updatedAt:'2030-06-16T12:00:00Z'};return event},
    async readCalendarEvent(_claim,id){assert.equal(id,eventId);return event},
    async calendar(){return calendar},
  };
  const storage=new Map(),store={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
  const view=mountStaffEntryPortalInbox({target,client,getContext:()=>owner,current:()=>true,onSessionExpired(){},getStorage:()=>store,doc});
  return{doc,target,view,client,owner,calls,get requestRow(){return requestRow},get event(){return event}};
}
const control=(root,key)=>[...root.querySelectorAll('[data-portal-inbox-focus]')].find(n=>n.dataset.portalInboxFocus===key);
const click=(doc,node)=>{assert.ok(node);doc.emit('pointerdown',node);node.focus();node.events.click()};

test('dedicated Staff Portal handoff opens the exact committed event and returns to the same request filter, page and focus',async t=>{
  const h=fixture();t.after(()=>h.view.dispose());await h.view.ready;await h.view.inbox.controller.apply({claimId:claim,status:'all'});assert.equal(h.view.inbox.controller.state.pageDepth,1);assert.equal(h.view.inbox.controller.state.page.nextCursor,'synthetic-page-2');assert.equal(await h.view.inbox.controller.more(),true);assert.equal(h.view.inbox.controller.state.pageDepth,2);assert.deepEqual(h.view.inbox.controller.state.page.items.map(row=>row.id),[otherRequest,request]);await h.view.inbox.controller.open(request);
  const writer=h.view.inbox.writer;assert.equal(await writer.begin('schedule'),true);
  writer.edit({title:'Synthetic appointment',startsAt:'2030-06-16T10:00',endsAt:'2030-06-16T11:00',location:'Synthetic room',description:'Synthetic description'});
  assert.equal(writer.review(),true);assert.equal(await writer.confirm(),true,JSON.stringify({state:writer.state,request:h.requestRow,event:h.event,calls:h.calls}));assert.equal(writer.state.committed.recordId,eventId);
  const savedPage=h.view.inbox.controller.state.page,open=control(h.view.route,'write-calendar-source');assert.ok(open);click(h.doc,open);
  await waitShared(()=>Boolean(h.view.calendar?.controller.view().detail?.record?.id===eventId));
  assert.equal(h.view.calendar.controller.view().detail.record.claimId,claim);assert.equal(h.view.calendar.controller.view().range.from,'2030-06-16');
  const back=h.view.route.querySelector('[data-staff-portal-calendar-back]');assert.ok(back);click(h.doc,back);
  await waitShared(()=>h.doc.activeElement?.dataset.portalInboxFocus==='write-calendar-source'&&!h.view.route.querySelector('[data-staff-portal-calendar-handoff]'));
  assert.equal(h.view.inbox.controller.state.claimId,claim);assert.equal(h.view.inbox.controller.state.status,'all');assert.equal(h.view.inbox.controller.state.pageDepth,2);assert.equal(h.view.inbox.controller.state.page.nextCursor,null);assert.deepEqual(h.view.inbox.controller.state.page.items.map(row=>row.id),[otherRequest,request]);assert.equal(h.view.inbox.controller.state.page,savedPage,'the loaded page 2 remains mounted behind the Agenda handoff');
  assert.equal(h.view.inbox.controller.state.selectedId,request);assert.equal(h.view.inbox.controller.state.detail.status,'answered');assert.equal(h.view.inbox.controller.state.detail.response,'Scheduled for June 16.');
});
