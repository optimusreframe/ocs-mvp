export class SharedTestElement{
 constructor(tag,doc){this.tagName=tag;this.doc=doc;this.children=[];this.dataset={};this.attrs={};this.events={};this.textContent='';this.value='';this.disabled=false;this.parent=null;this.selectionStart=0;this.selectionEnd=0;}
 append(...nodes){for(let n of nodes){if(typeof n==='string'){const t=new SharedTestElement('#text',this.doc);t.textContent=n;n=t}n.remove();n.parent=this;this.children.push(n)}}
 replaceChildren(...nodes){for(const n of this.children)n.parent=null;this.children=[];this.textContent='';this.append(...nodes)}remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null}
 get childNodes(){return this.children}get isConnected(){return this===this.doc.body||Boolean(this.parent?.isConnected)}contains(n){return this===n||this.children.some(c=>c.contains(n))}
 setAttribute(k,v){this.attrs[k]=v}getAttribute(k){return this.attrs[k]??null}addEventListener(k,fn){this.events[k]=fn}removeEventListener(k){delete this.events[k]}reportValidity(){return true}
 querySelectorAll(selector){const all=this.children.flatMap(n=>[n,...n.querySelectorAll('*')]);if(selector==='*')return all;if(selector.startsWith('[data-')){const key=selector.slice(6,-1).replace(/-([a-z])/g,(_,c)=>c.toUpperCase());return all.filter(n=>Object.hasOwn(n.dataset,key))}return all.filter(n=>n.tagName===selector)}
 focus(){if(this.disabled)return;this.doc.activeElement=this;this.doc.emit('focusin',this)}setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b}
}
export function sharedDocument(lang='es'){const listeners=new Map(),doc={documentElement:{lang},createElement(tag){return new SharedTestElement(tag,this)},addEventListener(k,fn){if(!listeners.has(k))listeners.set(k,new Set());listeners.get(k).add(fn)},removeEventListener(k,fn){listeners.get(k)?.delete(fn)},emit(type,target){for(const fn of listeners.get(type)??[])fn({type,target})}};doc.body=doc.createElement('body');doc.activeElement=doc.body;return doc}
export const sharedText=n=>[n,...n.querySelectorAll('*')].map(n=>n.textContent).join(' ');
export const sharedControl=(doc,key)=>doc.body.querySelectorAll('[data-shared-view-focus]').find(n=>n.dataset.sharedViewFocus===key&&n.isConnected);
export const flushShared=async()=>{await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r))};

export async function waitShared(predicate){for(let i=0;i<200;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5))}throw Error('Expected synthetic sharing state was not observed')}
