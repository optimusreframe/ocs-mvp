import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
// Execute the actual browser helper, not a mirrored implementation.
const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
const start=source.indexOf('let accessibleFieldSequence=0;');
const end=source.indexOf('\nfunction observeDynamicAccessibleControls',start);
function fixture(){
 const fields=[],labels=[];
 const field=(type,name='',label=null)=>{const attrs={},node={type,name,id:'',dataset:{},get labels(){return this.type==='hidden'?null:labels.filter(l=>l.htmlFor?l.htmlFor===this.id:l.child===this)},getAttribute:k=>attrs[k]??null,setAttribute:(k,v)=>attrs[k]=v,matches:()=>true,querySelectorAll:()=>[],closest:()=>null,parentElement:{querySelector:()=>labels[0]??null}};if(label){const l={child:node,htmlFor:'',text:label};labels.push(l)}fields.push(node);return node;};
 const root={querySelectorAll:()=>fields},context={document:root};vm.createContext(context);vm.runInContext(source.slice(start,end),context);
 return {field,fields,labels,run:target=>context.ensureAccessibleControls(target??root)};
}
test('An edit note hidden ID cannot steal the implicit title label or receive generated identity',()=>{const f=fixture(),title=f.field('text','title','Editar nota'),body=f.field('textarea','body','Contenido'),id=f.field('hidden','noteId');f.run();assert.equal(f.labels[0].htmlFor,'');assert.equal(title.labels.length,1);assert.equal(body.labels.length,1);assert.equal(id.id,'');assert.equal(id.name,'noteId');assert.equal(id.getAttribute('aria-label'),null);f.run();assert.equal(title.labels.length,1)});
test('A hidden root field never changes even with a nearby visible label, explicit ID and private metadata',()=>{const f=fixture(),title=f.field('text','title','Visible title'),hidden=f.field('hidden','');hidden.id='synthetic-private-marker';hidden.value='private <em>literal</em>';f.run(hidden);assert.equal(f.labels[0].htmlFor,'');assert.equal(hidden.name,'');assert.equal(hidden.id,'synthetic-private-marker');assert.equal(hidden.value,'private <em>literal</em>');assert.equal(hidden.getAttribute('aria-label'),null);assert.equal(title.id,'')});
test('Hidden fields in any order preserve explicit labels and all literal values and handlers',()=>{for(const first of[true,false]){const f=fixture();let hidden;if(first)hidden=f.field('hidden','receipt');const title=f.field('text','title','Title');title.id='synthetic-visible-title';f.labels[0].htmlFor=title.id;if(!first)hidden=f.field('hidden','receipt');const handler=()=>{},value='<strong>synthetic literal</strong>';title.value=value;title.oninput=handler;hidden.value='synthetic-receipt';f.run();assert.equal(f.labels[0].htmlFor,title.id);assert.equal(title.labels.length,1);assert.equal(title.value,value);assert.equal(title.oninput,handler);assert.equal(hidden.id,'')}});
test('Create controls and unlabelled visible controls retain existing identity and fallback behavior',()=>{const f=fixture(),title=f.field('text','title','Nueva nota');f.run();const id=title.id;assert.ok(id.startsWith('ocs-demo-field-'));assert.equal(title.labels.length,1);f.run();assert.equal(title.id,id);const g=fixture(),unlabelled=g.field('search');g.run();assert.equal(unlabelled.name,unlabelled.id);assert.equal(unlabelled.getAttribute('aria-label'),'Campo de demo')});
