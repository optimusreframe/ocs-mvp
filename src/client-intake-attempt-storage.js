const STORAGE_KEY='ocs.client-create-attempt.v1';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function storeClientCreateAttempt(storage,key,context){
  if(!storage||!UUID.test(String(key||''))||!context||typeof context.actor!=='string'||typeof context.role!=='string'||typeof context.agencyId!=='string')return false;
  try{storage.setItem(STORAGE_KEY,JSON.stringify({key,actor:context.actor,role:context.role,agencyId:context.agencyId}));return true}catch{return false}
}

export function readClientCreateAttempt(storage,context){
  if(!storage||!context)return null;
  try{
    const raw=storage.getItem(STORAGE_KEY);if(!raw)return null;
    const attempt=JSON.parse(raw);
    if(!UUID.test(String(attempt?.key||'')))return null;
    if(attempt.actor!==context.actor||attempt.role!==context.role||attempt.agencyId!==context.agencyId){storage.removeItem(STORAGE_KEY);return null}
    return {key:attempt.key};
  }catch{return null}
}

export function clearClientCreateAttempt(storage,key=null){
  if(!storage)return false;
  try{
    if(key){const raw=storage.getItem(STORAGE_KEY);if(!raw)return false;const current=JSON.parse(raw);if(current?.key!==key)return false}
    storage.removeItem(STORAGE_KEY);return true;
  }catch{return false}
}

export function clientCreateAttemptStorageKey(){return STORAGE_KEY}
