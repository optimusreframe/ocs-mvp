import {setup as setupReader,note,claimId,tick,fail,deferred,installMainBridge} from './staff-notes-read-test-fixture.js';
import * as controller from './staff-notes-mutations.js';
function setup(options={}) {
 const state={latest:note,read:options.read};
 const h=setupReader({...options,read:async(...args)=>state.read?state.read(...args):{items:state.latest.status===args[1].status&&(!args[1].classification||state.latest.classification===args[1].classification)?[state.latest]:[],nextCursor:null}});
 h.calls.writes=[];h.calls.invalidations=[];
 const valuesStore=new Map(),storage={getItem:k=>valuesStore.get(k)??null,setItem:(k,v)=>valuesStore.set(k,v),removeItem:k=>valuesStore.delete(k)};h.ctx.staffNoteWriteStorage=storage;h.ctx.sessionStorage=storage;h.storage=storage;h.stored=valuesStore;h.ctx.staffAuthSession.snapshot.selectedAgency.membershipId='81111111-1111-4111-8111-111111111111';
 Object.assign(h.api,{async readCapabilitiesSnapshot(){return{role:'adjuster',capabilities:['claims.read','notes.read',...(h.ctx.staffNotesWrite?['notes.write']:[])],accessPolicy:{noteAccess:h.ctx.staffNotesAccess}}},async readNoteWriteIntent(claimId,kind,targetId,version){return{claimId,kind,targetId,version,state:'unknown',recordId:null}},async cancelNoteWriteIntent(claimId,kind,targetId,version){return{claimId,kind,targetId,version,state:'cancelled',recordId:null}},async readNote(){return state.latest}});

 Object.assign(h.api,{async createNote(id,fields,key){h.calls.writes.push({kind:'create',args:[id,fields,key]});return state.latest={...note,...fields,id:'synthetic-created-note',version:1}},async updateNote(id,noteId,version,fields,key){h.calls.writes.push({kind:'update',args:[id,noteId,version,fields,key]});return state.latest={...note,...fields,id:noteId,version:version+1}}});
 h.ctx.retryableMutationOutcome=error=>!Number.isInteger(error.status)||error.status===408||error.status===429||error.status>=500;
 h.ctx.invalidateCustomerClaimNotesAfterStaffWrite=data=>h.calls.invalidations.push(data);
 const values={title:'Synthetic edited note',body:'Synthetic edited body',classification:'internal'};
 h.form={isConnected:true,reportValidity:()=>true,dataset:{},elements:{namedItem:name=>({get value(){return values[name]||''},set value(value){values[name]=value}})}};
 h.open=(row=note)=>{controller.beginStaffNoteEdit(h.ctx,row);h.editing=row;controller.bindStaffNoteForm(h.ctx,h.form,row)};
 h.bind=()=>controller.bindStaffNoteForm(h.ctx,h.form,h.editing);
 h.fields=patch=>Object.assign(values,patch);
 h.prepare=()=>controller.saveStaffNoteWithContext(h.ctx,h.form);h.confirm=()=>controller.confirmStaffNoteReview(h.ctx);h.save=async()=>{await h.prepare();if(h.ctx.staffNotesDraft?.reviewRequired)await h.confirm()};
 h.prepareChange=(row=note,restore=false)=>controller.changeStaffNoteStatus(h.ctx,row,restore);h.change=async(row=note,restore=false)=>{await h.prepareChange(row,restore);if(h.ctx.staffNotesDraft?.reviewRequired)await h.confirm()};
 h.retry=()=>controller.retryStaffNoteMutation(h.ctx);
 h.state=state;h.controller=controller;
 return h;
}
export{setup,note,claimId,tick,fail,deferred,installMainBridge};
