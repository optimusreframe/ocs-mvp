// In-memory exclusion before a durable marker exists. No fields or credentials.
const registries=new WeakMap();
export function createTaskWriteLease(journal){let held=null;const token=Symbol('Task command review');
 function slot(){const s=typeof journal.scope==='function'?journal.scope():journal.read();if(s.error||!s.storage)return null;let entries=registries.get(s.storage);if(!entries){entries=new Map();registries.set(s.storage,entries)}const old=entries.get(s.storageKey);if(old&&!old.current())entries.delete(s.storageKey);return{entries,key:s.storageKey}}
 function release(){if(held?.entries.get(held.key)?.token===token)held.entries.delete(held.key);held=null}
 return Object.freeze({owned(){const s=slot();return Boolean(s&&s.entries.get(s.key)?.token===token)},otherBlocked(){const s=slot();return Boolean(s?.entries.has(s.key)&&s.entries.get(s.key).token!==token)},blocked(){const s=slot();return Boolean(s?.entries.has(s.key))},acquire(current){const s=slot();if(!s||!current())return false;if(s.entries.get(s.key)?.token===token)return true;if(s.entries.has(s.key))return false;s.entries.set(s.key,{token,current});held=s;return true},release});
}
