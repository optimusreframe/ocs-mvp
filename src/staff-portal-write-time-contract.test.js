import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaffPortalWriteController} from './staff-portal-write-controller.js';

const agency='11111111-1111-4111-8111-111111111111';
const member='71111111-1111-4111-8111-111111111111';
const claim='61111111-1111-4111-8111-111111111111';
const request='93333333-3333-4333-8333-333333333333';
const auth={mode:'workspace-unavailable',selectedAgency:{agencyId:agency,membershipId:member,role:'adjuster'}};
const row=Object.freeze({id:request,claimId:claim,category:'appointment',status:'in_review',title:'Synthetic request',response:'',version:2});
const appointment=(startsAt,endsAt)=>({title:'Synthetic appointment',startsAt,endsAt,location:'Synthetic room',description:'Synthetic description'});

function writer(){
 let writes=0;
 const client={
  async readCapabilitiesSnapshot(){return{role:'adjuster',capabilities:['claims.read','portal_requests.read','portal_requests.write','calendar.write']};},
  async readPortalRequest(){return row;},
  async schedulePortalRequest(){writes++;return{id:'a1111111-1111-4111-8111-111111111111'};}
 };
 const values=new Map(),storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 return{controller:createStaffPortalWriteController({client,getContext:()=>auth,getRecord:()=>row,storage:()=>storage,readScheduleZone:async()=>({timeZone:'America/New_York',settingsVersion:1})}),writes:()=>writes};
}

async function review(fields){const result=writer();assert.equal(await result.controller.begin('schedule'),true);result.controller.edit(fields);return{...result,reviewed:result.controller.review()};}

test('explicit RFC3339 appointment instants remain unchanged and compare by instant including offset and fractional seconds',async()=>{
 const result=await review(appointment('2030-06-16T16:00:00.123456Z','2030-06-16T13:00:01.123457-03:00'));
 assert.equal(result.reviewed,true);
 assert.equal(result.controller.state.review.body.startsAt,'2030-06-16T16:00:00.123456Z');
 assert.equal(result.controller.state.review.body.endsAt,'2030-06-16T13:00:01.123457-03:00');
 result.controller.dispose();
});

test('datetime-local appointment values still use strict agency civil time and reject nonexistent DST time',async()=>{
 const valid=await review(appointment('2030-06-16T12:00','2030-06-16T13:00'));
 assert.equal(valid.reviewed,true);
 assert.equal(valid.controller.state.review.body.startsAt,'2030-06-16T16:00:00.000Z');
 valid.controller.dispose();
 const gap=await review(appointment('2026-03-08T02:30','2026-03-08T03:30'));
 assert.equal(gap.reviewed,false);
 assert.equal(gap.controller.state.message,'invalid');
 gap.controller.dispose();
});

test('explicit instant validation rejects invalid dates, reversed ends and sub-millisecond intervals before any write',async()=>{
 const badDate=await review(appointment('2030-02-30T16:00:00Z','2030-02-30T17:00:00Z'));
 assert.equal(badDate.reviewed,false);
 badDate.controller.dispose();
 const reversed=await review(appointment('2030-06-16T13:00:00+02:00','2030-06-16T10:00:00Z'));
 assert.equal(reversed.reviewed,false);
 reversed.controller.dispose();
 const subMillisecond=await review(appointment('2030-06-16T16:00:00.123001Z','2030-06-16T16:00:00.123999Z'));
 assert.equal(subMillisecond.reviewed,false);
 assert.equal(subMillisecond.controller.state.marker,null);
 assert.equal(await subMillisecond.controller.confirm(),false);
 assert.equal(subMillisecond.controller.state.marker,null);
 assert.equal(subMillisecond.writes(),0);
 subMillisecond.controller.dispose();
});
