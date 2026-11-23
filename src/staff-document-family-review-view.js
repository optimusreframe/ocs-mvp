import {captureReplacementFocus} from './task-mutation-focus.js';
import {familyReviewCopy,familyRequirementCopy} from './staff-document-family-review-copy.js';
export function captureFamilyReviewFocus(doc,current,container){const key=doc.activeElement?.dataset?.familyReviewFocus;if(!key)return()=>false;const origin=doc.activeElement,guard=captureReplacementFocus(doc,origin,current,()=>{const nodes=[...container()?.querySelectorAll('[data-family-review-focus]')??[]];return nodes.find(n=>n.dataset.familyReviewFocus===key&&!n.disabled)||nodes.find(n=>n.dataset.familyReviewFocus==='heading')||nodes.find(n=>n.dataset.documentVersionFocus==='panel-heading');});return()=>{const result=guard.restore();guard.dispose();return result;};}
export function renderFamilyReview({doc,model,lang='es',membershipId,current,onAction}){
 if(!model.available||!model.selected&&!model.marker&&!model.storageError&&!model.error&&!model.loading)return null;
 const c=familyReviewCopy[lang]??familyReviewCopy.es,requirements=familyRequirementCopy[lang]??familyRequirementCopy.es,root=doc.createElement('section'),busy=model.loading||model.command?.busy;
 root.dataset.documentFamilyReview='';root.id='ocs-family-review';root.setAttribute('data-ocs-locale-preserve','');root.className='staff-document-family-review';root.setAttribute('aria-labelledby','ocs-family-review-heading');root.setAttribute('aria-busy',String(Boolean(busy)));
 const el=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;},add=(tag,text)=>{const n=el(tag,text);root.append(n);return n;};
 const button=(parent,key,text,value,disabled=false)=>{const b=el('button',text);b.type='button';b.className='btn sm';b.dataset.familyReviewFocus=key+(typeof value==='string'?':'+value:'');b.disabled=Boolean(busy||disabled);b.addEventListener('click',()=>{if(current()&&b.isConnected!==false&&root.contains(b)&&!b.disabled)void onAction(key,value);});parent.append(b);return b;};
 const fields=(parent,items)=>{const list=el('dl');for(const [label,value]of items)list.append(el('dt',label),el('dd',String(value)));parent.append(list);};
 const date=value=>new Date(value).toLocaleString(lang==='en'?'en-US':'es-US'),num=value=>new Intl.NumberFormat(lang).format(value),heading=add('h4',c.title);heading.id='ocs-family-review-heading';heading.tabIndex=-1;heading.dataset.familyReviewFocus='heading';add('p',c.note);
 if(model.selected)add('strong',model.selected.fileName);if(model.loading)add('p',c.loading).setAttribute('role','status');
 if(model.error)add('p',c[model.error]??c.error).setAttribute('role','alert');
 if(model.storageError){add('p',c.storage).setAttribute('role','alert');button(root,'inspect',c.inspect);return root;}
 if(model.marker&&!model.selected){add('p',c.pending).setAttribute('role','status');button(root,'openPending',c.openPending);return root;}
 if(!model.selected){button(root,'close',c.close);return root;}
 button(root,'close',c.close);
 const command=model.command??{},actions=el('div');actions.className='family-review-actions';
 if(command.message)add('p',c[command.message]??c.uncertain).setAttribute('role',['denied','changed','storage'].includes(command.message)?'alert':'status');
 if(command.preview){add('p',c[command.preview.kind==='request'?'requestPreview':command.preview.result==='rejected'?'rejectPreview':'acceptPreview']);button(actions,'confirm',c.confirm,undefined,model.peerBlocked);button(actions,'back',c.back);root.append(actions);}
 else if(command.marker){if(command.cancelReview){add('p',c.cancelWarning);button(actions,'confirmCancel',c.confirmCancel,undefined,model.peerBlocked);button(actions,'backCancel',c.backCancel);}else{add('p',c.pending);button(actions,'recover',c.recover);button(actions,'reviewCancel',c.reviewCancel,undefined,model.peerBlocked);}root.append(actions);}
 if(command.result)fields(root,[[c.requestId,command.result.id],[c.state,c[command.result.state]]]);
 for(const kind of ['evidence','reviews']){
  const section=el('section'),title=el('h5',c[kind]);section.append(title);const page=model.pages[kind],err=model.errors[kind];
  if(err){section.append(el('p',c[err]??c.error));button(section,'page',err==='changed'?c.latest:c.retry,{list:kind,cursor:err==='changed'?null:model.cursors[kind]},model.locked);}
  else if(page){if(!page.items.length)section.append(el('p',c.empty));else{const list=el('ol');for(const row of page.items){const item=el('li');item.append(el('span',kind==='evidence'?c.observed+' '+date(row.recordedAt):c[row.state]+' · '+date(row.requestedAt)));button(item,kind==='evidence'?'evidence':'review',kind==='evidence'?c.details:c.reviewDetail,row.id,model.locked||model.peerBlocked);list.append(item);}section.append(list);}
   const pager=el('div');pager.className='family-review-actions';if(model.cursors[kind]!==null)button(pager,'page',c.latest,{list:kind,cursor:null},model.locked);if(page.nextCursor)button(pager,'page',c.next,{list:kind,cursor:page.nextCursor},model.locked);section.append(pager);
  }root.append(section);
 }
 if(model.detail){const e=model.detail,s=e.snapshot,section=el('section');section.append(el('h5',c.evidence));fields(section,[[c.observed,date(e.recordedAt)],[c.current,e.inventoryCurrent?c.yes:c.no],[c.revision,s.documentVersion+'.'+s.visibilityRevision],[c.objects,num(s.knownObjectCount)],[c.versions,num(s.observationCount)],[c.archive,c[s.archiveState]],[c.holds,num(s.activeBlobHolds+s.activeMetadataHolds)],[c.references,num(s.foreignCurrentReferences+s.foreignVersionReferences+s.foreignExportReferences)],[c.policy,s.policyApproved?c.yes:c.unapproved],[c.days,s.retentionDays===null?c.unapproved:num(s.retentionDays)]]);section.append(el('h6',c.requirements));const list=el('ul');for(const key of e.reviewRequirements)list.append(el('li',requirements[key]));section.append(list);
  if(!model.review)button(section,'request',c.request,undefined,model.locked||model.peerBlocked||!e.inventoryCurrent);
  else{const r=model.review;fields(section,[[c.requestId,r.id],[c.state,c[r.state]],[c.requester,r.requesterActorId]]);if(r.decision)fields(section,[[c.decision,r.decision.id],[c.observed,date(r.decision.decidedAt)]]);const self=r.requesterMembershipId===membershipId,stale=!r.inventoryCurrent||!r.requesterCurrent||!e.inventoryCurrent;if(self)section.append(el('p',c.own));if(stale)section.append(el('p',c.stale));if(e.status==='blocked')section.append(el('p',c.blocked));if(r.state==='requested'){button(section,'accept',c.accept,undefined,model.locked||model.peerBlocked||self||stale||e.status==='blocked');button(section,'reject',c.reject,undefined,model.locked||model.peerBlocked||self||stale);}}
  root.append(section);
 }return root;
}
