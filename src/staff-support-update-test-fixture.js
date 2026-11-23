import{supportCreationFixture}from'./staff-support-creation-test-fixture.js';
import{supportTicket,supportId,supportMember}from'./staff-support-test-fixture.js';
export function supportUpdateFixture(){const h=supportCreationFixture();let record=supportTicket(),lose=false;const writes=[],intents=new Map(),owners=[{membershipId:'71111111-1111-4111-8111-111111111111',displayLabel:'Synthetic <b>owner</b>'}];h.read.detail=record;h.read.selectedId=record.id;h.read.capabilities=['support.tickets.read','support.tickets.write','support.tickets.assign'];
 const updateSdk={currentRecord:async()=>record,owners:async(id,version)=>({ticketId:id,version,items:owners,nextCursor:null}),readIntent:async(id,ref,key)=>({ticketId:id,...ref,state:intents.get(key)??'unknown',recordId:intents.get(key)==='committed'?id:null}),cancelIntent:async(id,ref,key)=>{if(!intents.has(key))intents.set(key,'cancelled');return updateSdk.readIntent(id,ref,key)},update:async(id,version,fields,key)=>{if(intents.get(key)==='cancelled')throw Object.assign(Error(),{status:409});if(!intents.has(key)){writes.push({id,version,fields,key});record=supportTicket({...record,...fields,version:version+1});intents.set(key,'committed')}if(lose)throw Error('uncertain');return record}};
 h.client.supportUpdates=async({current})=>{if(!current())throw Object.assign(Error(),{status:409});return updateSdk};
 // The existing fixture's role/capability snapshot is used without new authority.
 return{...h,updateSdk,writes,intents,owners,get record(){return record},setRecord:v=>record=v,setLose:v=>lose=v,supportId,supportMember};
}
