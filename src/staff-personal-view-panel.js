import {sharedViewsBlocked,beginSharedViewsRender,renderSharedViewsLauncher} from './staff-shared-view-launcher.js';
import {claimSharedViewHost} from './staff-shared-view-host.js';
import {createStaffPersonalViewController} from './staff-personal-view-controller.js';
import {STAFF_CLAIM_VIEW_COLUMNS} from '../packages/ocs-domain/src/staff-claim-views.js';
import {personalViewText as personalText} from './staff-personal-view-i18n.js';
const mounts=new WeakMap();
const focusKey=node=>node?.dataset?.personalViewFocus;
function capture(m){const node=m.document.activeElement;if(!m.root?.contains?.(node)||!focusKey(node))return null;return {key:focusKey(node),start:node.selectionStart,end:node.selectionEnd,epoch:m.epoch};}
function restore(m,snapshot){if(!snapshot||snapshot.epoch!==m.epoch||!m.root?.isConnected)return false;const nodes=[...(m.root.querySelectorAll?.('[data-personal-view-focus]')??[])];const node=nodes.find(n=>focusKey(n)===snapshot.key&&!n.disabled)??nodes.find(n=>!n.disabled);if(!node)return false;m.painting=true;node.focus();if(node.setSelectionRange&&Number.isInteger(snapshot.start))try{node.setSelectionRange(snapshot.start,snapshot.end)}catch{}m.painting=false;return true;}
// Full gate renders replace the portfolio too. Carry focus only while no user
// interaction has superseded it; a late network response must not steal focus.
export function beginPersonalViewGateRender(context,document){return beginPersonalViewRender(context.staffPersonalClaimViews,document);}
export function beginPersonalViewRender(controller,document){
 const finishShared=beginSharedViewsRender(controller);const m=controller&&mounts.get(controller);if(!m)return finishShared;
 const focused=capture(m)??m.localPending;if(focused)m.pending=focused;m.painting=true;
 return()=>{m.painting=false;if(finishShared())return true;if(m.pending&&controller.allowed()&&m.root?.isConnected&&restore(m,m.pending)){m.pending=null;return true;}return Boolean(m.pending||document.activeElement&&document.activeElement!==document.body&&document.activeElement.isConnected);};
}
export function renderStaffPersonalViews(context,document=globalThis.document){
 if(!context.staffCapabilitiesVerified||context.staffClaimsLoading)return null;
 let controller=context.staffPersonalClaimViews;
 if(controller&&!controller.current()){controller.dispose();controller=null;}
 if(!controller){controller=createStaffPersonalViewController(context,{externallyBlocked:()=>sharedViewsBlocked(context.staffPersonalClaimViews)});context.staffPersonalClaimViews=controller;}
 if(!controller)return null;
 return renderPersonalViewPanel(controller,{document,columns:[...STAFF_CLAIM_VIEW_COLUMNS,...(context.staffClaimsPage?.customFieldColumns??[]).map(field=>({key:'custom:'+field.fieldKey,label:field.label}))],sharedHost:claimSharedViewHost(context,controller),hasClientFilter:Boolean(context.staffClaimsClientFilter),clearClient:()=>controller.clearClient()});
}
export function renderPersonalViewPanel(controller,{document=globalThis.document,columns=STAFF_CLAIM_VIEW_COLUMNS,text=personalText,sharedHost=null,hasClientFilter=false,clearClient=()=>{},onSharedViewsChange=()=>{}}={}){
 if(!controller?.allowed())return null;
 let m=mounts.get(controller);
 if(!m){m={document,root:null,unsubscribe:null,epoch:0,painting:false,pending:null,localPending:null};const supersede=event=>{if(!m.painting&&(event.type!=='focusin'||!m.root?.contains?.(event.target))){m.epoch++;m.pending=null;m.localPending=null}};
  for(const kind of ['pointerdown','keydown','focusin'])document.addEventListener?.(kind,supersede,true);
  controller.onDispose(()=>{m.unsubscribe?.();for(const kind of ['pointerdown','keydown','focusin'])document.removeEventListener?.(kind,supersede,true);mounts.delete(controller)});mounts.set(controller,m);
 }
 m.unsubscribe?.();const root=document.createElement('section');root.className='ocs-staff-personal-views';root.setAttribute('aria-label',text('title'));m.root=root;
 const paint=()=>{
  if(!controller.current()||m.root!==root)return;const finishShared=beginSharedViewsRender(controller),peerBlocked=sharedViewsBlocked(controller);const focused=capture(m)??m.localPending;if(focused)m.localPending=focused;m.painting=true;root.replaceChildren();const s=controller.state;
  const el=(tag,key)=>{const n=document.createElement(tag);if(key)n.textContent=text(key);return n};
  const live=node=>controller.allowed()&&m.root===root&&root.isConnected!==false&&(!root.contains||root.contains(node));
  const literal=node=>{node.setAttribute('data-portal-translate','off');return node};
  const button=(key,handler,{disabled=false,focus=key}={})=>{const b=el('button',key);b.type='button';b.className='btn';b.disabled=s.busy||peerBlocked||disabled;b.dataset.personalViewFocus=focus;b.addEventListener('click',()=>{if(live(b))void handler()});return b};
  root.append(el('h2','title'),el('p','note'));
  const controls=el('div');controls.className='ocs-staff-personal-view-actions';controls.append(button('refresh',()=>controller.refresh()),button('new',()=>controller.newView(),{disabled:s.mutationPending}));
  const label=el('label','choose'),select=el('select');select.dataset.personalViewFocus='choose';select.disabled=s.busy||peerBlocked||s.mutationPending;select.setAttribute('aria-label',text('choose'));
  const blank=el('option','choose');blank.value='';select.append(blank);for(const view of s.items){const option=literal(el('option'));option.value=view.id;option.textContent=view.name;select.append(option)}select.value=s.selected?.id??'';select.addEventListener('change',()=>{if(!live(select))return;if(select.value)void controller.select(select.value);else controller.newView()});label.append(select);root.append(controls,label);
  if(s.loaded&&!s.items.length)root.append(el('p','empty'));
  const form=el('form');form.className='ocs-staff-personal-view-editor';const nameLabel=el('label','name'),name=el('input');name.type='text';name.name='personal-view-name';name.maxLength=80;name.autocomplete='off';name.value=s.name;name.disabled=s.busy||peerBlocked||s.mutationPending;name.dataset.personalViewFocus='name';name.setAttribute('aria-label',text('name'));name.addEventListener('input',()=>{if(live(name))controller.draft({name:name.value})});nameLabel.append(name);form.append(nameLabel);
  const fieldset=el('fieldset'),legend=el('legend','columns');fieldset.append(legend);for(const option of columns){const column=typeof option==='string'?option:option.key;const choice=el('label'),checkbox=el('input');checkbox.type='checkbox';checkbox.value=column;checkbox.checked=s.columns.includes(column);checkbox.disabled=s.busy||peerBlocked||s.mutationPending;checkbox.dataset.personalViewFocus='column-'+column;checkbox.addEventListener('change',()=>{if(!live(checkbox))return;const values=[...fieldset.querySelectorAll('input')].filter(n=>n.checked).map(n=>n.value);controller.draft({columns:values})});const columnLabel=typeof option==='string'?el('span',column):literal(el('span'));if(typeof option!=='string')columnLabel.textContent=option.label;choice.append(checkbox,columnLabel);fieldset.append(choice)}form.append(fieldset);
  const actions=el('div');actions.className='ocs-staff-personal-view-actions';actions.append(button('showColumns',()=>controller.showColumns(),{disabled:!s.columns.length||s.mutationPending}));
  if(s.selected){actions.append(button('apply',()=>controller.apply(),{disabled:s.mutationPending||Boolean(s.pending)}),button('save',()=>controller.update(),{disabled:s.mutationPending||Boolean(s.pending)}),button('replace',()=>controller.update({replaceFilters:true}),{disabled:s.mutationPending||Boolean(s.pending)}),button('remove',()=>controller.confirmDelete(),{disabled:s.mutationPending||Boolean(s.pending)}));}
  else actions.append(button('create',()=>controller.create(),{disabled:s.storageError||Boolean(s.pending)||s.mutationPending}));
  form.addEventListener('submit',event=>{event.preventDefault()});form.append(actions,el('p','current'));root.append(form);
  if(hasClientFilter){root.append(el('p','filteredClient'),button('clearClient',clearClient));}
  if(s.confirm){const confirmation=el('div');confirmation.setAttribute('role','group');confirmation.setAttribute('aria-label',text('confirm'));confirmation.append(button('confirm',()=>controller.remove()),button('back',()=>controller.keep()));root.append(confirmation);}
  if(s.pending){root.append(el('p','pending'),button('read',()=>controller.recover()),button('fence',()=>controller.recover('fence')));if(s.canRetry)root.append(button('retry',()=>controller.recover('retry')));}
  if(s.mutationPending){root.append(button('retryMutation',()=>controller.retryMutation()),button('reread',()=>controller.reread()));}
  const status=el('p');status.setAttribute('role','status');status.dataset.personalViewStatus='';status.textContent=text(s.storageError?'storage':s.busy?'loading':s.message);root.append(status);
  const shared=renderSharedViewsLauncher(controller,sharedHost,{document,notify:()=>{paint();onSharedViewsChange()}});if(shared)root.append(shared);
  m.painting=false;finishShared();if(restore(m,focused))m.localPending=null;
 };
 m.unsubscribe=controller.subscribe(paint);paint();return root;
}
