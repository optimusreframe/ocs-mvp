import {createTaskWriteLease} from './task-write-lease.js';
// Claim metadata and command journals serialize within the same JS/storage context.
export function createClaimWriteLease(journal){
 const scope=()=>{const s=journal.scope();return s.error?s:{...s,storageKey:s.leaseKey}};
 const lease=createTaskWriteLease({scope});
 return Object.freeze({...lease,acquire(current,{untilRelease=false}={}){const s=scope();return !s.error&&s.current()&&current()&&lease.acquire(untilRelease?()=>true:()=>s.current()&&current())}});
}
