import {applyPortalPreviewLanguage} from './portal-preview-i18n.js';
import {taskReadAssigneeLabel} from './task-read-reference.js';
const owners=new WeakMap();
export function bindStaffTaskOwnerLabel(node,task){owners.set(node,task);node.setAttribute('data-staff-task-owner','');}
const languageSync=new WeakMap();
function createStaffLanguageButton({document,root,current,blocked,changeLanguage,taskOnly=false}){
 const button=document.createElement('button');button.type='button';button.className='btn sm';button.setAttribute(taskOnly?'data-staff-task-language':'data-staff-interface-language','');button.setAttribute('data-portal-translate','off');let pending=false;
 const sync=()=>{const es=document.documentElement?.lang==='es';button.textContent=es?'English':'Español';button.setAttribute('aria-label',taskOnly?(es?'Ver tareas en inglés':'View tasks in Spanish'):(es?'Cambiar interfaz a inglés':'Change interface to Spanish'));const unavailable=blocked()||!current();button.disabled=unavailable||taskOnly&&pending;button.setAttribute('aria-disabled',String(pending||unavailable));};languageSync.set(button,sync);sync();
 button.addEventListener('click',async()=>{
  if(pending||blocked()||!current())return;const target=document.documentElement?.lang==='es'?'en':'es';pending=true;button.setAttribute('aria-busy','true');sync();
  button.removeAttribute('aria-description');
  try{await changeLanguage(target);if(!current())return;const language=document.documentElement?.lang==='es'?'es':'en';applyPortalPreviewLanguage(root,language);for(const owner of root.querySelectorAll('[data-staff-task-owner]')){const task=owners.get(owner);if(task)owner.textContent=taskReadAssigneeLabel(task,language);}}
  catch{button.setAttribute('aria-description',document.documentElement?.lang==='es'?'No se pudo cambiar el idioma. Reintenta.':'The language could not be changed. Try again.');}
  finally{pending=false;button.removeAttribute('aria-busy');sync();}
 });return button;
}

export function createStaffTaskLanguageButton(options){return createStaffLanguageButton({...options,taskOnly:true})}
export function createStaffInterfaceLanguageButton(options){return createStaffLanguageButton(options)}
export function syncStaffLanguageButton(button){languageSync.get(button)?.()}
