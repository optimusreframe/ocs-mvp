import test from 'node:test';
import assert from 'node:assert/strict';
import {focusStaffAuthDefaultTarget} from './staff-auth-default-focus.js';
function fixture(){
 const body={},doc={body,activeElement:body,defaultView:{innerWidth:390,innerHeight:844}},calls=[];
 const card={getBoundingClientRect:()=>({left:14,right:376,top:14,bottom:822})};
 const target={isConnected:true,disabled:false,rect:{left:30,right:360,top:100,bottom:140},hidden:false,inert:false,ariaHidden:false,layout:true,
  closest(selector){return selector==='.ocs-staff-auth-card'?card:this.hidden||this.inert||this.ariaHidden?{}:null;},getClientRects(){return this.layout?[{}]:[];},getBoundingClientRect(){return this.rect;},
  focus(options){calls.push(['focus',options]);doc.activeElement=this;this.onFocus?.();},scrollIntoView(options){calls.push(['scroll',options]);this.onScroll?.();}};
 const gate={querySelector:selector=>selector==='.ocs-staff-auth-card'?card:target,querySelectorAll:()=>[target]};
 return{doc,target,gate,card,calls};
}
test('visible current default focus does not move scroll position',()=>{const h=fixture();assert.equal(focusStaffAuthDefaultTarget(h.doc,h.gate),true);assert.equal(h.doc.activeElement,h.target);assert.deepEqual(h.calls,[['focus',{preventScroll:true}]])});
for(const side of ['above-card','below-card','left-card','right-card','below-viewport','above-visual-viewport','below-visual-viewport'])test(`default focus brings ${side} target into view`,()=>{
 const h=fixture();if(side==='above-card')Object.assign(h.target.rect,{top:-1668,bottom:-1628});if(side==='below-card')Object.assign(h.target.rect,{top:900,bottom:940});if(side==='left-card')Object.assign(h.target.rect,{left:-100,right:230});if(side==='right-card')Object.assign(h.target.rect,{left:100,right:430});if(side==='below-viewport'){h.card.getBoundingClientRect=()=>({left:0,right:390,top:0,bottom:1000});Object.assign(h.target.rect,{top:850,bottom:890});}if(side.includes('visual-viewport')){h.doc.defaultView.visualViewport={offsetTop:200,offsetLeft:0,height:300,width:390};Object.assign(h.target.rect,side.startsWith('above')?{top:100,bottom:140}:{top:600,bottom:640});}
 assert.equal(focusStaffAuthDefaultTarget(h.doc,h.gate),true);assert.deepEqual(h.calls,[['focus',{preventScroll:true}],['scroll',{block:'center',inline:'nearest'}]]);
});
for(const invalid of ['disabled','disconnected','hidden','inert','aria-hidden','no-layout','zero-area'])test(`default selection skips ${invalid} target and uses the next eligible current control`,()=>{
 const h=fixture(),other={...h.target,rect:{left:40,right:360,top:200,bottom:240}};if(invalid==='disabled')h.target.disabled=true;if(invalid==='disconnected')h.target.isConnected=false;if(invalid==='hidden')h.target.hidden=true;if(invalid==='inert')h.target.inert=true;if(invalid==='aria-hidden')h.target.ariaHidden=true;if(invalid==='no-layout')h.target.layout=false;if(invalid==='zero-area')Object.assign(h.target.rect,{bottom:100});h.gate.querySelectorAll=()=>[h.target,other];assert.equal(focusStaffAuthDefaultTarget(h.doc,h.gate),true);assert.equal(h.doc.activeElement,other);assert.deepEqual(h.calls,[['focus',{preventScroll:true}]]);
});
test('no eligible target leaves focus and scroll alone',()=>{const h=fixture();h.target.disabled=true;assert.equal(focusStaffAuthDefaultTarget(h.doc,h.gate),false);assert.equal(h.doc.activeElement,h.doc.body);assert.deepEqual(h.calls,[])});
for(const change of ['focus-refused','focus-moved','detached-on-focus'])test(`default focus does not scroll after ${change}`,()=>{const h=fixture();Object.assign(h.target.rect,{top:-100,bottom:-60});if(change==='focus-refused')h.target.focus=options=>h.calls.push(['focus',options]);if(change==='focus-moved')h.target.onFocus=()=>{h.doc.activeElement={};};if(change==='detached-on-focus')h.target.onFocus=()=>{h.target.isConnected=false;};assert.equal(focusStaffAuthDefaultTarget(h.doc,h.gate),false);assert.deepEqual(h.calls,[['focus',{preventScroll:true}]])});
test('missing measurement or empty clipping region does not cause an unbounded scroll',()=>{for(const missing of ['rect','clip']){const h=fixture();if(missing==='rect')delete h.target.getBoundingClientRect;else h.doc.defaultView.visualViewport={offsetTop:0,offsetLeft:0,height:0,width:0};assert.equal(focusStaffAuthDefaultTarget(h.doc,h.gate),true);assert.deepEqual(h.calls,[['focus',{preventScroll:true}]])}});
