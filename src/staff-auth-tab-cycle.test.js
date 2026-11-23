import test from 'node:test';
import assert from 'node:assert/strict';
import {trapStaffAuthTab,focusStaffAuthDefaultTarget,bindStaffAuthTabCycle} from './staff-auth-default-focus.js';
function fixture(){
 const doc={activeElement:null};let nodes=[];
 const card={tabIndex:-1,isConnected:true,getClientRects:()=>[{}],getBoundingClientRect:()=>({left:0,right:400,top:0,bottom:400}),querySelectorAll:()=>nodes,contains:n=>n===card||nodes.includes(n),focus(){doc.activeElement=card}};
 const node=(name,fields={})=>({name,tabIndex:0,isConnected:true,getClientRects:()=>[{}],getBoundingClientRect:()=>({left:10,right:90,top:10,bottom:50}),focus(){doc.activeElement=this},...fields});
 const a=node('first'),b=node('middle'),c=node('last');nodes=[a,b,c];
 function key(active,extra={}){doc.activeElement=active;const e={key:'Tab',preventDefault(){this.defaultPrevented=true},...extra};const handled=trapStaffAuthTab(e,card,doc);return{handled,prevented:Boolean(e.defaultPrevented),active:doc.activeElement}}
 return{doc,card,a,b,c,node,key,set nodes(value){nodes=value}};
}
test('authenticated dialog wraps last/first while native inner Tab and modified browser shortcuts remain untouched',()=>{
 const h=fixture();assert.equal(h.key(h.c).active,h.a);assert.equal(h.key(h.a,{shiftKey:true}).active,h.c);
 assert.deepEqual(h.key(h.b),{handled:false,prevented:false,active:h.b});
 for(const extra of [{key:'Escape'},{ctrlKey:true},{altKey:true},{metaKey:true},{defaultPrevented:true}])assert.equal(h.key(h.c,extra).handled,false);
});
test('current replacement controls determine boundaries, detached and stale controls never receive focus',()=>{
 const h=fixture(),replacement=h.node('replacement');h.c.isConnected=false;h.nodes=[h.a,h.b,replacement];assert.equal(h.key(replacement).active,h.a);assert.equal(h.key(h.a,{shiftKey:true}).active,replacement);assert.equal(h.key(h.c).active,h.a);
});
test('disabled, fieldset-disabled, hidden, inert, aria-hidden, non-rendered and negative tabindex controls are skipped',()=>{
 const h=fixture();h.nodes=[h.a,...[{disabled:true},{matches:()=>true},{closest:()=>({hidden:true})},{getClientRects:()=>[]},{tabIndex:-1},{isConnected:false},{getBoundingClientRect:()=>({left:0,right:0,top:0,bottom:0})}].map((v,i)=>h.node('excluded'+i,v)),h.c];assert.equal(h.key(h.a,{shiftKey:true}).active,h.c);assert.equal(h.key(h.c).active,h.a);
});
test('empty or fully disabled dialog keeps Tab on its programmatic card target and removed dialog does nothing',()=>{
 const h=fixture();h.nodes=[];assert.equal(h.key(h.card).active,h.card);assert.equal(h.key(h.card,{shiftKey:true}).active,h.card);h.card.isConnected=false;assert.equal(h.key(h.card).prevented,false);
});
test('single available control cycles both directions and supports focus recovery from outside',()=>{
 const h=fixture();h.nodes=[h.b];for(const shiftKey of[false,true]){assert.equal(h.key(h.b,{shiftKey}).active,h.b);assert.equal(h.key({}, {shiftKey}).active,h.b)}
});
test('positive tabindex follows browser tab order before normal DOM order',()=>{
 const h=fixture();h.a.tabIndex=2;h.b.tabIndex=1;assert.equal(h.key(h.c).active,h.b);assert.equal(h.key(h.b,{shiftKey:true}).active,h.c);
});
test('radio groups expose their checked member or first eligible member, independently by form',()=>{
 const h=fixture(),form={},a=h.node('choice',{type:'radio',form}),b=h.node('choice',{type:'radio',form,checked:true}),other=h.node('choice',{type:'radio',form:{}});h.nodes=[a,b,other];assert.equal(h.key(other).active,b);assert.equal(h.key(b,{shiftKey:true}).active,other);b.checked=false;assert.equal(h.key(other).active,a);
});
test('pending card with no eligible action receives default focus without changing background or scrolling unboundedly',()=>{
 const h=fixture(),gate={querySelector:selector=>selector==='.ocs-staff-auth-card'?h.card:null,querySelectorAll:()=>[]};assert.equal(focusStaffAuthDefaultTarget(h.doc,gate),true);assert.equal(h.doc.activeElement,h.card);
});
test('provisional card and loaded view reuse one keyboard listener across renders',()=>{
 const h=fixture(),listeners=[];h.card.addEventListener=(type,handler)=>listeners.push({type,handler});bindStaffAuthTabCycle(h.card,h.doc);bindStaffAuthTabCycle(h.card,h.doc);assert.equal(listeners.length,1);assert.equal(h.card.tabIndex,-1);h.doc.activeElement=h.c;listeners[0].handler({key:'Tab',preventDefault(){}});assert.equal(h.doc.activeElement,h.a);
});
