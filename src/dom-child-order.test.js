import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {orderChildrenPreservingFocus} from './dom-child-order.js';
function fixture(names) {
 const document={activeElement:null},moves=[];
 const parent={ownerDocument:document,childNodes:[],insertBefore(node,reference){
   if(node===document.activeElement||node.contains(document.activeElement))document.activeElement=null;
   this.childNodes.splice(this.childNodes.indexOf(node),1);
   const i=reference===null?this.childNodes.length:this.childNodes.indexOf(reference);assert.ok(i>=0);
   this.childNodes.splice(i,0,node);moves.push(node.name);
 }};
 const nodes=Object.fromEntries(names.map(name=>{const node={name,parentNode:parent,contains:active=>active?.container===node};Object.defineProperty(node,'nextSibling',{get(){return parent.childNodes[parent.childNodes.indexOf(node)+1]||null}});return [name,node]}));
 parent.childNodes=names.map(x=>nodes[x]);return {document,parent,nodes,moves,order:()=>parent.childNodes.map(x=>x.name)};
}
function permutations(items){if(!items.length)return [[]];return items.flatMap((x,i)=>permutations(items.filter((_,j)=>j!==i)).map(xs=>[x,...xs]));}
test('every child can retain itself or a descendant as focus anchor across every order',()=>{
 for(const order of permutations(['header','grid','journey','audit']))for(const focus of order)for(const descendant of [false,true]){
  const f=fixture(['header','grid','journey','audit']);const active=descendant?{container:f.nodes[focus]}:f.nodes[focus];f.document.activeElement=active;
  orderChildrenPreservingFocus(f.parent,order.map(x=>f.nodes[x]));assert.deepEqual(f.order(),order);assert.equal(f.document.activeElement,active);assert.ok(!f.moves.includes(focus));
 }
});
test('unlisted content and text nodes keep relative order before managed panels',()=>{
 const f=fixture(['header','whitespace','api-summary','audit','grid']);const active={container:f.nodes.header};f.document.activeElement=active;
 orderChildrenPreservingFocus(f.parent,[f.nodes.header,f.nodes.grid,f.nodes.audit]);assert.deepEqual(f.order(),['whitespace','api-summary','header','grid','audit']);assert.equal(f.document.activeElement,active);
});
test('same order renders without any DOM movements or focus calls',()=>{
 const f=fixture(['api-summary','header','grid']);orderChildrenPreservingFocus(f.parent,[f.nodes.header,f.nodes.grid]);assert.deepEqual(f.moves,[]);
});
test('outside focus stays untouched and managed order matches append semantics',()=>{
 const f=fixture(['header','grid','api-summary','audit']);const outside={};f.document.activeElement=outside;
 orderChildrenPreservingFocus(f.parent,[f.nodes.audit,f.nodes.header,f.nodes.grid]);assert.deepEqual(f.order(),['api-summary','audit','header','grid']);assert.equal(f.document.activeElement,outside);
});
test('invalid lists fail before moving any node',()=>{
 const f=fixture(['header','grid']);for(const ordered of [[f.nodes.header,f.nodes.header],[{parentNode:null}]])assert.throws(()=>orderChildrenPreservingFocus(f.parent,ordered),TypeError);assert.deepEqual(f.moves,[]);
});
test('deferred dashboard rendering uses order helper instead of detaching every panel',()=>{
 const s=readFileSync(new URL('./dashboard-demo-panels.js',import.meta.url),'utf8');assert.match(s,/orderChildrenPreservingFocus\(dashboard, ordered\)/);assert.doesNotMatch(s,/ordered\.forEach\(.*dashboard\.append/);
});
