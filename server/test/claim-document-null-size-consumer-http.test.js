import test from 'node:test';
import assert from 'node:assert/strict';
import {claimCommandFixture} from './claim-command-write-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {documentCreationPanelFixture,waitDocumentCreation as wait} from '../../src/staff-document-creation-panel-test-fixture.js';
const bytes=Buffer.from('%PDF-1.4\nT2198 synthetic unknown-size bytes\n%%EOF\n');
async function setup(t,declaredSize){
 const f=await claimCommandFixture(t),actor=f.h.actors['admin-a'];f.h.setActor(actor);
 const wire=[],origin='http://127.0.0.1:'+f.h.app.server.address().port;
 const client=createStaffClaimsWorkspace({agencyId:f.h.agency,fetchImpl:async(path,options={})=>{const r=await fetch(origin+path,options);wire.push({method:options.method??'GET',path,status:r.status});return r;}});
 const file=new File([bytes],'T2198 synthetic.pdf',{type:'application/pdf'});
 const row=await client.createClaimDocument(f.claimId,{fileName:file.name,mediaType:file.type,documentType:'other',classification:'customer_shareable',byteSize:declaredSize});
 const map=new Map(),store={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const view=await documentCreationPanelFixture(t,{client,claimId:f.claimId,clientId:f.clientId,agencyId:f.h.agency,membershipId:actor.membershipId,role:actor.role,store});
 view.host.querySelectorAll('[data-document-resume]')[0].events.click();
 await wait(()=>view.panel.metadataBlocked&&view.text().includes('Metadatos confirmados'));
 return{f,view,wire,client,file,row,map,async send(){view.select(file,'other','customer_shareable');view.submit();await wait(()=>view.control('start')?.disabled===false&&(view.text().includes('cuarentena privada')||view.text().includes('No se pudo confirmar la carga')));},record:()=>client.readClaimDocument(f.claimId,row.id)};
}
for(const[title,size]of[['unknown',null],['declared matching',bytes.length]])test(`An existing ${title} size accepts explicit matching-file content once without another metadata creation`,async t=>{
 const h=await setup(t,size);assert.equal(h.row.byteSize,size);const before=h.wire.length;await h.send();
 assert.match(h.view.text(),/cuarentena privada/);assert.equal(h.view.panel.metadataBlocked,false);
 const row=await h.record();assert.equal(row.byteSize,bytes.length);assert.equal(row.status,'quarantined');assert.equal(row.scanStatus,'pending');assert.equal(row.classification,'customer_shareable');assert.equal(row.documentType,'other');assert.equal(row.id,h.row.id);assert.equal(row.version,2);
 const requests=h.wire.slice(before);assert.ok(requests.some(q=>q.method==='GET'&&q.path.endsWith('/documents/'+row.id)));assert.deepEqual(requests.filter(q=>q.method==='POST').map(q=>({path:q.path,status:q.status})),[{path:`/v1/claims/${h.f.claimId}/documents/${row.id}/content`,status:201}]);
 assert.equal(h.wire.filter(q=>q.method==='POST'&&q.path.endsWith('/documents')).length,1);assert.equal(h.map.size,0);
 const ledger=(await admin.query('SELECT event_type FROM audit_events WHERE agency_id=$1 AND object_id=$2 ORDER BY occurred_at,id',[h.f.h.agency,row.id])).rows;assert.deepEqual(ledger.map(q=>q.event_type),['document.metadata_registered','document.content_quarantined']);
});
for(const size of[0,bytes.length+1])test(`A declared size ${size} mismatch remains blocked without any byte request`,async t=>{
 const h=await setup(t,size);await h.send();assert.match(h.view.text(),/No se pudo confirmar la carga/);assert.equal(h.view.panel.metadataBlocked,true);assert.equal(h.wire.filter(q=>q.method==='POST'&&q.path.endsWith('/content')).length,0);const row=await h.record();assert.equal(row.byteSize,size);assert.equal(row.status,'metadata_only');assert.equal(row.version,1);
});
test('A stale unknown-size list entry cannot bypass a newly declared mismatching size on the fresh record',async t=>{
 const h=await setup(t,null);await admin.query('UPDATE documents SET byte_size=$3,content_version=content_version+1 WHERE agency_id=$1 AND id=$2',[h.f.h.agency,h.row.id,bytes.length+1]);await h.send();assert.match(h.view.text(),/No se pudo confirmar la carga/);assert.equal(h.wire.filter(q=>q.method==='POST'&&q.path.endsWith('/content')).length,0);const row=await h.record();assert.equal(row.byteSize,bytes.length+1);assert.equal(row.version,2);assert.equal(row.status,'metadata_only');
});
