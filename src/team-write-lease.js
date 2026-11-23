import {createTaskWriteLease} from './task-write-lease.js';
// Both durable Team journals serialize within the same JS/storage context.
export function createTeamWriteLease(journal){
 const scope=()=>{const s=journal.scope();return s.error?s:{...s,storageKey:'ocs.team-write.v1:'+s.storageKey.split(':').slice(-2).join(':')}};
 const lease=createTaskWriteLease({scope});
 return Object.freeze({...lease,acquire(current){const s=scope();return!s.error&&lease.acquire(()=>s.current()&&current())}});
}
