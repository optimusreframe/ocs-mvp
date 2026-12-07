import { claimTaskStatusOptions } from './claim-task-transitions.js';
import { createTaskOperationBarrier } from './task-operation-barrier.js';
import { createTaskWriteJournal, taskWriteFieldsDigest } from './task-write-journal.js';
import { projectBoundTaskReadRecord } from './staff-task-read-reference.js';

const changed = () => Object.assign(Error('Task command context changed.'), {status:409});
const inputOf = marker => ({kind:marker.kind, version:marker.version, itemId:marker.itemId});

export function claimTaskWriter({client, claimId, taskClientId=null, getContext, getStorage}) {
  const options = {getContext,getStorage};
  const parent=taskClientId?{claimId:null,clientId:taskClientId}:claimId;
  const journal = createTaskWriteJournal(options);
  const barrier = createTaskOperationBarrier(options);
  let original;
  async function task(id) {
    const value = projectBoundTaskReadRecord(await client.readTask(id),claimId,taskClientId);
    if (value.id!==id) throw changed();
    return value;
  }
  function own(marker,live) {
    if (!live() || !journal.matches(marker)) throw changed();
  }
  function sameTask(prior, fresh) {
    if (['version','status','title','dueAt','priority','assigneeMembershipId','checklistRequired'].some(key=>prior[key]!==fresh[key])) throw changed();
  }
  async function send(item, fields, kind, live, authorize, marker=null, assignment=null) {
    const before = journal.read();
    const allowed = marker && {family:'command',storageKey:before.storageKey,key:marker.key};
    if (!barrier.acquire(live,allowed)) throw changed();
    try {
      const fresh = await task(item.id);
      sameTask(item,fresh);
      if (!live()) throw changed();
      const input = {kind,version:item.version,itemId:null};
      if (kind==='reopen' ? fresh.status!=='done' || !fields.reason?.trim()
        : Object.hasOwn(fields,'status') && !claimTaskStatusOptions(fresh.status).slice(1).includes(fields.status)) throw changed();
      if (Object.hasOwn(fields,'assigneeMembershipId')) {
        if (assignment?.member.membershipId!==fields.assigneeMembershipId) throw changed();
        const choices=await client.readTaskAssignees(parent,{cursor:assignment.cursor});
        const matching=choices.items.filter(member=>member.membershipId===fields.assigneeMembershipId);
        if (!live() || matching.length!==1 || matching[0].role!==assignment.member.role
          || matching[0].displayLabel!==assignment.member.displayLabel) throw changed();
      }
      const digest = await taskWriteFieldsDigest(item.id,input,fields,{current:live});
      await authorize();
      if (!live() || !barrier.canWrite(allowed)) throw changed();
      if (marker) {
        own(marker,live);
        if (!original || digest!==marker.digest || original.marker.key!==marker.key) throw changed();
      } else {
        marker = journal.retain({...input,taskId:item.id,key:crypto.randomUUID(),digest});
        original = {item,fields,marker,assignment};
      }
      own(marker,live);
      const result = kind==='reopen'
        ? await client.reopenTask(parent,item.id,item.version,fields.reason,marker.key)
        : await client.updateTask(parent,item.id,item.version,fields,marker.key);
      own(marker,live);
      if (result.id!==item.id || result.claimId!==claimId || result.clientId!==taskClientId || result.version<=item.version
        || result.status!==(kind==='reopen'?'open':fields.status??item.status)
        || kind==='update' && Object.entries(fields).some(([key,value])=>key==='dueAt' && value!==null
          ? !result.dueAt || Date.parse(result.dueAt)!==Date.parse(value) : result[key]!==value)) throw changed();
      return marker;
    } finally { barrier.release(); }
  }
  async function resolve(marker,fence,live,authorize) {
    if (!barrier.acquireRecovery(live)) throw changed();
    try {
      await task(marker.taskId);
      if (fence) await authorize();
      own(marker,live);
      const method = fence ? 'cancelTaskWriteIntent' : 'readTaskWriteIntent';
      const proof = await client[method](marker.taskId,inputOf(marker),marker.key,()=>live() && journal.matches(marker));
      own(marker,live);
      return proof;
    } finally { barrier.release(); }
  }
  return {
    state: journal.read, available: () => barrier.canWrite(null), send, resolve,
    sameOriginal: marker => original?.marker.key===marker.key && journal.matches(marker) ? original : null,
    retire(marker) { journal.retire(marker); original=undefined; },
    forgetPrivate() { original=undefined; },
    dispose() { original=undefined; barrier.release(); },
  };
}
