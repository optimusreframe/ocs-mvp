import test from 'node:test';
import assert from 'node:assert/strict';
import {createBootFocusManager} from './boot-focus.js';
import {readFileSync} from 'node:fs';
function setup() {
  const log=[],document={body:{},activeElement:null};
  const node=(name,{visible=true,tagName='BUTTON'}={})=>({name,tagName,isConnected:true,disabled:false,blocked:false,visible,
    closest(){return this.blocked?{}:null},getClientRects(){return this.visible?[{}]:[]},hasAttribute(){return false},
    focus(){log.push(name);document.activeElement=this}});
  const heading=node('heading',{tagName:'H1'}),button=node('button'),overlay=node('overlay',{tagName:'DIV'});
  overlay.contains=x=>x===overlay;
  const shell={inert:false,contains:x=>x===button||x===heading,closest:()=>null,querySelectorAll:()=>[{isConnected:true,disabled:false,closest:()=>null,getClientRects:()=>[]},heading]};
  document.activeElement=button;
  return {document,shell,overlay,button,heading,log,manager:createBootFocusManager({document,shell,overlay})};
}
test('moves focus out before a loading shell becomes inert and restores visible trigger',()=>{
 const s=setup();s.manager.park();assert.equal(s.document.activeElement,s.overlay);assert.equal(s.shell.inert,false);assert.equal(s.overlay.tabIndex,-1);
 s.shell.inert=true;s.manager.park();s.shell.inert=false;s.overlay.isConnected=false;s.document.activeElement=s.document.body;s.manager.restore();assert.equal(s.document.activeElement,s.button);
});
test('completed onboarding hidden trigger falls back to visible main heading',()=>{
 const s=setup();s.manager.park();s.button.visible=false;s.document.activeElement=s.document.body;s.manager.restore();assert.equal(s.document.activeElement,s.heading);assert.equal(s.heading.tabIndex,-1);
});
test('auth blocking shell prevents restoration and preserves gate focus',()=>{
 const s=setup();s.manager.park();s.shell.inert=true;s.document.activeElement={};s.manager.restore();assert.deepEqual(s.log,['overlay']);
});
test('does not steal focus chosen by action or unrelated auth gate while parking',()=>{
 const s=setup();const gate={isConnected:true,closest:()=>null,getClientRects:()=>[{}]};s.document.activeElement=gate;s.manager.park();assert.deepEqual(s.log,[]);s.manager.restore();assert.equal(s.document.activeElement,gate);
});
test('removed or blocked targets and unavailable heading never receive focus',()=>{
 for(const kind of ['removed','blocked','disabled']){const s=setup();s.manager.park();if(kind==='removed')s.button.isConnected=false;if(kind==='blocked')s.button.blocked=true;if(kind==='disabled')s.button.disabled=true;s.heading.visible=false;s.document.activeElement=s.document.body;s.manager.restore();assert.deepEqual(s.log,['overlay']);}
});
test('bootstrap parks before both hide paths, restores after pending action and focuses retry',()=>{
 const s=readFileSync(new URL('./demo-bootstrap.js',import.meta.url),'utf8');
 assert.match(s,/bootFocus\.park\(\);\s*if \(appShell\) \{\s*appShell\.inert = true/g);
 assert.equal((s.match(/bootFocus\.park\(\)/g)||[]).length,2);
 assert.match(s,/action\?\.\(\);\s*requestAnimationFrame\(\(\) => bootFocus\.restore\(\)\);/);
 assert.match(s,/retry\.hidden = false;\s*retry\.focus/);
 assert.match(s,/await loadedApp\.fullDemoReady/);
 assert.match(s,/appShell\.inert = Boolean\(document\.querySelector\('\[data-staff-auth-gate\]'\)\)/);
 const app=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
 assert.match(app,/await bootStaffAuthSession\(\);\s*\}/);
});
