import {appendNoteSourceFields} from './staff-source-read-fields.js';
import{currentStaffNoteSource,loadStaffNoteSourceWithContext}from'./staff-notes-reader.js';
import{staffNotesMutationPending}from'./staff-notes-state.js';
import{beginStaffNoteEdit,staffNotesWritable}from'./staff-notes-mutations.js';
import{captureStaffHomeClaimFocus}from'./staff-home-claim-focus.js';
import{bindStaffSourceLanguage}from'./staff-source-language.js';
export function renderStaffNoteSource(context,doc=globalThis.document){
 const state=currentStaffNoteSource(context);if(!state)return null;
 const scope=context.staffClaimDetailReadIdentity,row=state.record,section=doc.createElement('section');section.className='ocs-staff-note ocs-staff-note-source';section.dataset.portalTranslate='off';section.dataset.noteSourceId=state.id;
 const el=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n},own=()=>section.isConnected!==false&&context.staffClaimDetailReadIdentity===scope&&currentStaffNoteSource(context)===state;
 const localize=bindStaffSourceLanguage(section,()=>own()&&state.record===row,doc),text=(tag,en,es)=>localize(el(tag),language=>language==='en'?en:es);
 const heading=row?el('h4',row.title):text('h4','Source note','Nota fuente');heading.tabIndex=-1;heading.dataset.noteSourceHeading='';heading.dataset.noteSourceId=state.id;section.append(heading);
 if(state.loading){const n=text('p','Reading the note…','Leyendo la nota…');n.setAttribute('role','status');section.append(n)}
 if(state.error){const copy=state.error==='changed'?['The note or its Claim changed. Refresh before continuing.','La nota o su claim cambió. Actualiza antes de continuar.']:state.error==='denied'?['Note access changed. Verify permissions.','El acceso a notas cambió. Verifica los permisos.']:['The note could not be read. Retry.','No se pudo leer la nota. Reintenta.'];const n=text('p',...copy);n.setAttribute('role','alert');section.append(n)}
 const busy=()=>Boolean(state.loading||context.staffNotesLoading||staffNotesMutationPending(context)||context.staffNotesEditingId||context.staffNotesDraft);
 if(row){appendNoteSourceFields({section,row,el,text,localize});
  if(context.staffNotesWrite){const action=(en,es,run)=>{const b=text('button',en,es);b.type='button';b.className='btn sm';b.disabled=busy()||!staffNotesWritable(context);b.addEventListener('click',()=>{if(own()&&!busy()&&staffNotesWritable(context)&&currentStaffNoteSource(context)?.record===row)void run(row)});section.append(b)};if(row.status==='active'){action('Edit note','Editar nota',note=>beginStaffNoteEdit(context,note));action('Archive note','Archivar nota',note=>context.archiveStaffNote(note))}else action('Restore note','Restaurar nota',note=>context.restoreStaffNote(note));}
 }
 const refresh=text('button','Refresh source note','Actualizar nota fuente');refresh.type='button';refresh.className='btn sm';refresh.dataset.noteSourceRefresh=state.id;refresh.disabled=busy()||!context.staffCapabilitiesVerified;refresh.addEventListener('click',async()=>{if(!own()||refresh.disabled||busy())return;const focus=captureStaffHomeClaimFocus(doc,{selector:'[data-note-source-refresh]'});try{await loadStaffNoteSourceWithContext(context,state.id);focus.finish(()=>context.staffClaimDetailReadIdentity===scope&&currentStaffNoteSource(context)?.id===state.id,context.staffAuthGate??section.parentNode)}finally{focus.cancel()}});section.append(refresh);return section;
}
