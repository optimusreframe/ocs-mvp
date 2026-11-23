import {createCalendarCommandJournal} from './calendar-command-journal.js';
const agencyId='11111111-1111-4111-8111-111111111111',membershipId='71111111-1111-4111-8111-111111111111',claim='61111111-1111-4111-8111-111111111111';
export function commandFixture(){
 const map=new Map();let auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}},live=true;
 const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k),key:i=>[...map.keys()][i]??null,get length(){return map.size}};
 const options={getContext:()=>auth,getStorage:()=>storage,isCurrent:()=>live};
 return{map,storage,options,journal:createCalendarCommandJournal(options),get auth(){return auth},set auth(v){auth=v},retire(){live=false},context(){return{staffAuthSession:{snapshot:auth},staffClaimsDetail:{id:claim},staffCalendarCreationStorage:storage}}};
}
