import {createTaskWriteJournal} from './task-write-journal.js';
import {validConversionReference} from './staff-import-claimwizard-conversion-sdk.js';

export function claimWizardConversionJournal(options) {
  const base=createTaskWriteJournal(options);
  const failure=()=>Error('The original conversion marker is unavailable.');
  function read(){
    try{
      const s=base.scope();
      if(s.error)throw failure();
      const slot=s.storageKey.replace('ocs.task-write.v1:','ocs.claimwizard-conversion.v1:');
      const raw=s.storage.getItem(slot);
      if(raw!==null && (typeof raw!=='string'||raw.length>1024))throw failure();
      const marker=raw===null?null:JSON.parse(raw);
      if(raw!==null && !validConversionReference(marker) || !s.current())throw failure();
      return {...s,slot,marker:marker&&Object.freeze(marker)};
    }catch{return {error:true,marker:null};}
  }
  const matches=marker=>{const s=read();return !s.error && validConversionReference(marker) && !!s.marker
    && Object.keys(marker).every(k=>s.marker[k]===marker[k]);};
  return Object.freeze({read,matches,retain(marker){
    const s=read();
    if(s.error||s.marker||!s.current()||!validConversionReference(marker))throw failure();
    s.storage.setItem(s.slot,JSON.stringify(marker));
    if(!s.current()||!matches(marker))throw failure();
  },retire(marker){
    const s=read();
    if(s.error||!matches(marker)||!s.current())throw failure();
    s.storage.removeItem(s.slot);
    if(!s.current()||s.storage.getItem(s.slot)!==null)throw failure();
  }});
}
