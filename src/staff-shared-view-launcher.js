const mounts=new WeakMap();
export const sharedViewsBlocked=personal=>Boolean(personal&&mounts.get(personal)?.controller?.blocked);
export function beginSharedViewsRender(personal){const m=personal&&mounts.get(personal);return m?.module?.beginSharedViewPanelRender(m.controller)??(()=>false);}
export function renderSharedViewsLauncher(personal,host,{document=globalThis.document,notify=()=>{}}={}){
 if(!host)return null;
 let m=mounts.get(personal);
 if(!m){
  m={host,alive:true,loading:false,controller:null,module:null,root:document.createElement('div'),notify,epoch:0};mounts.set(personal,m);
  // A later user interaction supersedes the opener's requested focus. Losing
  // a disabled/removed opener to BODY alone is not a new user focus choice.
  const supersede=event=>{if(event.type!=='focusin'||event.target!==document.body&&!m.root.contains(event.target))m.epoch++;};
  for(const kind of['pointerdown','keydown','focusin'])document.addEventListener?.(kind,supersede,true);
  personal.onDispose(()=>{m.alive=false;m.controller?.dispose();m.root.replaceChildren();for(const kind of['pointerdown','keydown','focusin'])document.removeEventListener?.(kind,supersede,true);mounts.delete(personal)});
 }
 m.notify=notify;
 const english=()=>String(document.documentElement?.lang??'es').startsWith('en');
 if(m.controller){
  const close=document.createElement('button');close.type='button';close.className='btn';close.textContent=english()?'Close shared views':'Cerrar vistas compartidas';close.disabled=m.controller.blocked;
  close.addEventListener('click',()=>{
   if(!m.alive||!m.root.contains(close)||m.controller?.blocked)return;
   const restore=document.activeElement===close,epoch=m.epoch;
   m.controller?.dispose();m.controller=null;m.module=null;m.notify();
   if(restore&&epoch===m.epoch&&personal.current()&&m.root.isConnected){const open=m.root.querySelectorAll('button')[0];if(open&&!open.disabled)open.focus();}
  });
  m.root.replaceChildren(close,m.module.renderSharedViewPanel(m.controller,m.host,{document}));return m.root;
 }
 m.root.replaceChildren();const open=document.createElement('button');open.type='button';open.className='btn';open.textContent=english()?'Open shared views':'Abrir vistas compartidas';open.dataset.sharedViewOpen='';open.disabled=m.loading||!m.host.ready();
 open.addEventListener('click',async()=>{
  if(!m.alive||!personal.current()||!m.host.ready()||m.loading||!m.root.contains(open)||!m.root.isConnected)return;
  const focus=document.activeElement===open,epoch=m.epoch;
  m.loading=true;open.disabled=true;
  try{
   const[module,{createSharedViewController}]=await Promise.all([import('./staff-shared-view-panel.js'),import('./staff-shared-view-controller.js')]);
   if(!m.alive||!personal.current()||!m.host.ready())return;
   m.module=module;m.controller=createSharedViewController(m.host,m.host.options);if(!m.controller)return;
   m.controller.subscribe(()=>{if(m.alive)m.notify()});m.root.replaceChildren(module.renderSharedViewPanel(m.controller,m.host,{document}));await m.controller.refresh();
  }catch{if(m.alive&&m.root.contains(open))open.textContent=english()?'Try opening again':'Reintentar apertura';}
  finally{
   m.loading=false;
   if(m.alive){
    open.disabled=false;if(personal.current())m.notify();
    if(focus&&epoch===m.epoch&&m.controller?.allowed()&&m.root.isConnected){const state=m.controller.state,target=state.pendingPublication?'publication-read':state.pendingGrant?'grant-read':state.mutationPending?'reread':'received';const first=[...m.root.querySelectorAll('[data-shared-view-focus]')].find(n=>n.dataset.sharedViewFocus===target&&!n.disabled);first?.focus();}
   }
  }
 });
 m.root.append(open);return m.root;
}
