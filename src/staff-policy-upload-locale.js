const documents=new WeakMap();
export function bindPolicyUploadLocale(doc,root,paint){
 const Observer=doc.defaultView?.MutationObserver??globalThis.MutationObserver;if(typeof Observer!=='function')return;
 let state=documents.get(doc);if(!state){const bindings=new Set(),observer=new Observer(records=>{const changed=records.some(r=>r.type==='attributes'&&r.target===doc.documentElement&&r.attributeName==='lang');for(const entry of bindings){if(entry.root.isConnected===false){bindings.delete(entry);continue}if(changed)entry.paint(doc.documentElement.lang==='en'?'en':'es')}});observer.observe(doc.documentElement,{attributes:true,attributeFilter:['lang'],childList:true,subtree:true});state={bindings,observer};documents.set(doc,state)}state.bindings.add({root,paint});
}
