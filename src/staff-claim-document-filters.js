export const emptyStaffClaimDocumentFilters=()=>({query:'',status:'',classification:''});
export function clearStaffClaimDocumentFilters(state){state.query='';state.status='';state.classification='';state.filterDraft=emptyStaffClaimDocumentFilters();}
export function renderStaffClaimDocumentFilters({draft,loading,classifications,current,onDraft,onApply},doc=document){
 const el=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;},form=el('form');form.className='staff-claim-doc-toolbar';form.setAttribute('role','search');form.setAttribute('aria-label','Filtrar documentos del claim');
 const query=el('input');query.type='search';query.maxLength=100;query.value=draft.query;query.setAttribute('aria-label','Buscar documentos del claim');const qLabel=el('label','Buscar por nombre');qLabel.append(query);form.append(qLabel);
 const select=(label,name,value,options)=>{const wrapper=el('label',label),input=el('select');input.setAttribute('aria-label',name);for(const[v,text]of options){const option=el('option',text);option.value=v;option.selected=v===value;input.append(option)}input.value=value;wrapper.append(input);form.append(wrapper);return input;};
 const status=select('Estado','Filtrar documentos por estado',draft.status,[['','Todos'],['metadata_only','Solo metadatos'],['quarantined','En cuarentena'],['available_internal','Disponibles'],['archived','Archivados']]),classification=select('Clasificación','Filtrar documentos por clasificación',draft.classification,[['','Todas'],...classifications]);
 const live=()=>form.isConnected&&current(form),values=()=>({query:query.value,status:status.value,classification:classification.value}),capture=()=>{if(live())onDraft(values())};
 query.addEventListener('input',capture);status.addEventListener('change',capture);classification.addEventListener('change',capture);
 const apply=el('button','Aplicar filtros');apply.type='submit';apply.className='btn primary';apply.disabled=loading;form.append(apply);
 form.addEventListener('submit',event=>{event.preventDefault();if(!live())return;const next=values();onDraft(next);onApply({...next,query:next.query.trim()});});return form;
}
