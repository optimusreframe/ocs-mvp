import {createStaffInterfaceLanguageButton,syncStaffLanguageButton} from './staff-task-language.js';
const controls=new WeakMap(),labels=new WeakMap();
export function bindStaffInterfaceLanguageLabel(node,copy,document=node.ownerDocument){const value=Object.freeze({en:String(copy.en),es:String(copy.es)});labels.set(node,value);node.setAttribute('data-staff-interface-language-label','');node.setAttribute('data-portal-translate','off');node.textContent=value[document.documentElement?.lang==='es'?'es':'en'];}
function syncLabels(root,document){const language=document.documentElement?.lang==='es'?'es':'en';for(const node of root.querySelectorAll('[data-staff-interface-language-label]')){const copy=labels.get(node);if(copy)node.textContent=copy[language];}}
function identity(context){
 const auth=context.staffAuthSession.snapshot,agency=auth.selectedAgency;
 if(auth.mode!=='workspace-unavailable'||!agency?.agencyId||!agency.membershipId)return null;
 return JSON.stringify([auth.mode,agency.agencyId,agency.membershipId,agency.role??agency.roleLabel??'']);
}
// Persistent card control: body reads/rerenders do not replace an in-flight language choice.
export function syncStaffInterfaceLanguageControl(context,document,card){
 const key=identity(context),prior=controls.get(card),gate=context.staffAuthGate;
 if(!key||typeof context.changeStaffInterfaceLanguage!=='function'){
  prior?.element.remove();controls.delete(card);return null;
 }
 if(prior?.key===key&&prior.gate===gate&&prior.element.isConnected!==false){
  prior.context=context;syncStaffLanguageButton(prior.button);return prior.button;
 }
 prior?.element.remove();
 const element=document.createElement('div');element.className='actions ocs-staff-interface-language-controls';element.setAttribute('data-staff-interface-language-controls','');
 const record={key,gate,context,element,button:null};
 const current=()=>controls.get(card)===record&&identity(record.context)===key&&record.context.staffAuthGate===gate&&card.isConnected!==false&&element.isConnected!==false;
 record.button=createStaffInterfaceLanguageButton({document,root:card,current,blocked:()=>false,changeLanguage:async language=>{await record.context.changeStaffInterfaceLanguage(language);if(current())syncLabels(card,document);}});
 element.append(record.button);controls.set(card,record);card.insertBefore(element,card.querySelector('[data-auth-body]'));syncStaffLanguageButton(record.button);return record.button;
}
