const bindings=new WeakMap();
const normalize=language=>language==='es'?'es':'en';
// Register only interface text. Record titles/bodies/locations are never enrolled.
export function bindStaffSourceLanguage(section,current,doc=section.ownerDocument){
 if(typeof current!=='function')throw TypeError('A current source owner is required.');
 const fields=[];bindings.set(section,{current,fields});section.dataset.staffSourceLanguage='';
 return(node,value)=>{if(typeof value!=='function')throw TypeError('A source text projector is required.');fields.push({node,value});node.textContent=value(normalize(doc?.documentElement?.lang));return node};
}
export function refreshStaffSourceLanguage(root,language){
 for(const section of[root,...(root?.querySelectorAll?.('[data-staff-source-language]')??[])]){
  const binding=bindings.get(section);if(!binding||section.isConnected===false||!binding.current())continue;
  for(const{node,value}of binding.fields){const text=value(normalize(language));if(node.textContent!==text)node.textContent=text}
 }
}
