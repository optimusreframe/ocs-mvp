import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import https from 'node:https';
import {request} from 'node:http';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chromium, nativeChromeExecutable} from './native-browser-runtime.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {createPortalPostgresTlsRelay} from './portal-postgres-tls-relay.js';
import {createPortalProductionPostgresFixture, portalPostgresIds} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {csvRow, csvText} from '../../src/staff-import-preview-test-fixture.js';
import {importReadFixture} from './staff-import-center-api-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {verifyStaffImportLinkedClaim} from './staff-entry-import-linked-claim-native.js';
import {verifyProviderExceptionCorrection} from './staff-provider-exception-correction-native.js';
import {verifyProviderReviewException} from './staff-provider-review-exception-native.js';
import {verifyProviderOmissionResolution} from './staff-provider-omission-resolution-native.js';
import {verifyConvertedBatchLifecycle} from './staff-provider-converted-batch-native.js';
import {verifyStaffProviderConversion} from './staff-provider-conversion-native.js';
import {verifyProviderGeneration} from './staff-provider-generation-native.js';
import {verifyStaffClaimWizard} from './staff-entry-claimwizard-native-check.js';
import {verifyStaffEntryTaskEdit} from './staff-entry-task-edit-native-check.js';
import {verifyStaffEntryTaskCreation} from './staff-entry-claim-task-create-native.js';
import {verifyStaffEntryDocumentWrites} from './staff-entry-document-native-check.js';

import {verifyStaffMultibatchPreview} from './staff-import-multibatch-browser-check.js';

const batchUrl = '/v1/import-center/batches/';
const evidence = apiTestEvidenceDirectory(import.meta.url);
const mime = {'.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.svg':'image/svg+xml'};
const control = (page, key) => page.locator('[data-staff-import-center] [data-import-read-focus="'+key+'"]');

async function manage(page, batch) {
  // Selecting the summary already requests a fresh, version-checked batch.
  await control(page, 'review-'+batch.id).click();
  const reader = page.locator('[data-staff-import-center]');
  // Allow the reader's own 15s cycle to settle before classifying its result.
  await page.locator('[data-staff-import-center][aria-busy="false"]').waitFor({timeout:16000});
  const manage = control(page,'manage-'+batch.id);
  assert.ok(await manage.count(), 'Batch review failed: '+await reader.locator('[role="alert"],[role="status"]').allTextContents());
  await manage.click();
  await page.locator('[data-import-lifecycle][aria-busy="false"]').waitFor();
}

async function verifyClaimPanels(page,agencyId,actor,portalFixture,holdUploadResponse,nextAssignee) {
  const claimId = portalPostgresIds.claim;
  const {rows:[document]} = await admin.query(`SELECT c.claim_number,d.file_name FROM claims c
    JOIN documents d ON d.agency_id=c.agency_id AND d.claim_id=c.id
    WHERE c.agency_id=$1 AND c.id=$2 AND d.id=$3`,[agencyId,claimId,portalPostgresIds.document]);
  assert.ok(document,'The seeded document belongs to the selected agency and claim');
  const {rows:[task]} = await admin.query(`INSERT INTO tasks
    (id,agency_id,claim_id,title,assignee_membership_id,priority,status,created_by)
    VALUES(gen_random_uuid(),$1,$2,'Synthetic Staff panel task',$3,'normal','open',$4) RETURNING id,title`,
    [agencyId,claimId,actor.membershipId,actor.id]);
  const search = page.locator('input[type=search]');
  const back = page.getByRole('button',{name:'Volver a la cartera',exact:true});
  await back.click();
  await search.fill(document.claim_number);
  await search.press('Enter');
  await page.locator('[data-staff-claim-open="'+claimId+'"]').click();
  await page.locator('[data-staff-claim-summary="'+claimId+'"]').waitFor();

  const reads = [];
  const collect = response=>{
    const url = new URL(response.url());
    if (url.pathname.startsWith('/v1/')) reads.push({method:response.request().method(),path:url.pathname,
      claimId:url.searchParams.get('claimId'),status:response.status()});
  };
  page.on('response',collect);
  try {
    await page.getByRole('button',{name:'Tareas del expediente',exact:true}).click();
    const tasks = page.locator('[data-staff-claim-tasks]');
    const openTask = tasks.locator('[data-staff-claim-task-open="'+task.id+'"]');
    await openTask.waitFor();
    assert.equal(await openTask.innerText(),task.title);
    await openTask.click();
    await tasks.locator('[data-staff-claim-task-detail="'+task.id+'"]').waitFor();
    const taskState = async () => (await admin.query(
      'SELECT status,version FROM tasks WHERE agency_id=$1 AND claim_id=$2 AND id=$3',[agencyId,claimId,task.id])).rows[0];
    await tasks.locator('[data-staff-task-transition="done"]').click();
    assert.deepEqual(await taskState(),{status:'open',version:1});
    await tasks.getByRole('button',{name:'Confirmar cambio de tarea',exact:true}).click();
    await tasks.getByText('Cambio confirmado.',{exact:true}).waitFor();
    assert.deepEqual(await taskState(),{status:'done',version:2});
    await tasks.getByLabel('Motivo de reapertura').fill('Reapertura sintética revisada');
    await tasks.getByRole('button',{name:'Revisar reapertura',exact:true}).click();
    assert.deepEqual(await taskState(),{status:'done',version:2});
    await tasks.getByRole('button',{name:'Confirmar cambio de tarea',exact:true}).click();
    await tasks.getByText('Cambio confirmado.',{exact:true}).waitFor();
    assert.deepEqual(await taskState(),{status:'open',version:3});
    await verifyStaffEntryTaskEdit({page,admin,agencyId,actor,claimId,taskId:task.id,nextAssignee});
    await verifyStaffEntryTaskCreation({page,agencyId,actor,claimId,admin});
    await page.getByRole('button',{name:'Documentos del expediente',exact:true}).click();
    await tasks.waitFor({state:'detached'});
    const documents = page.locator('[data-staff-claim-documents]');
    await documents.locator('li').filter({hasText:document.file_name}).waitFor();
    const documentWrites = await verifyStaffEntryDocumentWrites({
      page,agencyId,actor,claimId,claimNumber:document.claim_number,holdUploadResponse,documentId:portalPostgresIds.document,admin,privateStorageAdapter:portalFixture.privateStorageAdapter,portalFixture,
    });
    await back.click();
    await documents.waitFor({state:'detached'});
    await page.locator('[data-staff-claim-row="'+claimId+'"]').waitFor();
    assert.equal(await page.locator('[data-staff-claim-summary]').count(),0);
    const taskPath='/v1/tasks/'+task.id;
    assert.deepEqual(reads.filter(r=>r.method!=='GET').map(({method,path,status})=>({method,path,status})),[
      {method:'PATCH',path:taskPath,status:200},{method:'POST',path:taskPath+'/reopen',status:200},{method:'PATCH',path:taskPath,status:200},
      {method:'POST',path:'/v1/tasks',status:201}, ...documentWrites,
    ]);
    assert.equal(reads.filter(r=>r.method==='GET' && r.path===taskPath+'/write-intent' && r.status===200).length,3);
    assert.ok(reads.some(r=>r.path==='/v1/tasks' && r.claimId===claimId && r.status===200));
    assert.ok(reads.some(r=>r.path==='/v1/tasks/'+task.id && r.status===200));
    assert.ok(reads.some(r=>r.path==='/v1/claims/'+claimId+'/documents' && r.status===200));
    return {taskList:true,taskDetail:true,reviewedTaskEditAndReassignment:true,reviewedTaskTransition:true,reviewedReopen:true,reviewedTaskCreation:true,documentList:true,
      reviewedDocumentMetadata:true,firstUploadRecoveredAfterReloadAndSnapshotPurge:true,scannedPrivateUpload:true,reviewedDocumentPublication:true,portalDownloadBeforeAfter:true,portalDeniedWhileWithdrawn:true,retiredOnNavigation:true};
  } finally {
    page.off('response',collect);
  }
}

async function verifyTypedMapping(page,agencyId,actorId) {
  const record = 'STAFF-TYPED-MAPPING';
  const fields = [
    ['client','native_score','Puntuación local','number'],
    ['claim','native_confirmed','Confirmación local','boolean'],
  ];
  const versions = [];
  for (const [entity,key,label,type] of fields) {
    const result = await admin.query(`INSERT INTO agency_custom_fields
      (id,agency_id,entity_type,field_key,label,field_type,classification,required,created_by,updated_by)
      VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,'internal',true,$6,$6) RETURNING id,version`,
      [agencyId,entity,key,label,type,actorId]);
    versions.push(result.rows[0]);
  }
  versions.sort((a,b)=>a.id.localeCompare(b.id));
  const events = [];
  const collect = response => {
    const req = response.request();
    const url = new URL(response.url());
    if (url.pathname==='/v1/agency/custom-fields' || url.pathname.startsWith('/v1/import-center/')) {
      events.push({method:req.method(),path:url.pathname,entity:url.searchParams.get('entityType'),
        status:response.status(),body:req.method()==='POST'?req.postDataJSON():null});
    }
  };
  page.on('response',collect);
  try {
    const read = key => control(page,key);
    const preview = key => page.locator('[data-import-preview-focus="'+key+'"]');
    const draft = key => page.locator('[data-import-draft-focus="'+key+'"]');
    const [head,row] = csvText([csvRow(record)]).split('\n');
    await read('open-preview').click();
    await preview('file').setInputFiles({name:'mapped-fields.csv',mimeType:'text/csv',
      buffer:Buffer.from(head+',score column,confirmed column\n'+row+',0,false')});
    await preview('load-fields').click();
    await preview('custom-client-native_score').selectOption('score column');
    await preview('custom-claim-native_confirmed').selectOption('confirmed column');
    await preview('preview').click();
    async function verifyValues(container) {
      await container.waitFor();
      for (const [label,value] of [['Puntuación local','0'],['Confirmación local','false']]) {
        const term = container.locator('dt').filter({hasText:label});
        assert.equal(await term.evaluate(n=>n.nextElementSibling.textContent),value);
      }
    }
    await verifyValues(page.locator('[data-import-preview-row]'));
    await preview('proposal').click();
    await draft('select-'+record).check();
    await draft('action-'+record).selectOption('new');
    await draft('review').click();
    await verifyValues(page.locator('[data-import-draft-review-row]'));
    await draft('confirm').click();
    await draft('finish').waitFor();
    const saved = (await admin.query(`SELECT id,status,items FROM import_batches
      WHERE agency_id=$1 AND items @> $2::jsonb`,[agencyId,JSON.stringify([{sourceRecordId:record}])])).rows;
    assert.equal(saved.length,1);
    const [batch] = saved;
    assert.equal(batch.status,'draft');
    assert.deepEqual(batch.items[0].client.customFields,{native_score:0});
    assert.deepEqual(batch.items[0].claim.customFields,{native_confirmed:false});
    assert.deepEqual(batch.items[0].fieldVersions,versions);
    assert.equal((await admin.query('SELECT 1 FROM import_source_records WHERE agency_id=$1 AND batch_id=$2',[agencyId,batch.id])).rowCount,0);
    const catalogs = events.filter(e=>e.path==='/v1/agency/custom-fields');
    assert.ok(catalogs.length && catalogs.every(e=>e.method==='GET' && e.status===200));
    assert.deepEqual([...new Set(catalogs.map(e=>e.entity))].sort(),['claim','client']);
    const posts = events.filter(e=>e.method==='POST');
    const saves = posts.filter(e=>e.path==='/v1/import-center/batches');
    assert.equal(saves.length,1);
    assert.equal(saves[0].status,201);
    assert.ok(posts.some(e=>e.path==='/v1/import-center/preview' && e.status===200));
    for (const e of posts) {
      assert.ok(['/v1/import-center/batches','/v1/import-center/preview'].includes(e.path));
      assert.deepEqual(e.body.customFieldMapping,{client:{native_score:'score column'},claim:{native_confirmed:'confirmed column'}});
      assert.doesNotMatch(JSON.stringify(e.body),/NEVER SEND|unused PRIVATE/);
    }
    assert.deepEqual(saves[0].body.mappedFieldVersions,versions);
    return {catalogReads:catalogs.length,previewPosts:posts.length-1,draftCreates:saves.length,typedValuesVerified:true};
  } finally {
    page.off('response',collect);
  }
}

test('two Staff browser sessions submit, decide, cancel and reverse reviewed import batches', {timeout:240000}, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ocs-import-writer-'));
  const upstream = new URL(process.env.DATABASE_URL);
  const agencyId = portalPostgresIds.agency;
  const profile = process.env.OCS_NATIVE_STAFF_ARTIFACT ?? 'mixed';
  assert.ok(['mixed','staff'].includes(profile));
  const bundleId = process.env.OCS_NATIVE_STAFF_BUNDLE_ID;
  if (bundleId !== undefined) {
    assert.equal(profile, 'staff');
    assert.match(bundleId, /^[a-f0-9]{20}$/);
  }
  const artifact = bundleId
    ? path.resolve('.local-release', 'ocs-' + bundleId, 'dist')
    : path.resolve(profile === 'staff' ? 'dist-staff' : 'dist');
  const files = new Map();
  const hashes = {};
  for (const relative of await readdir(artifact,{recursive:true})) {
    if (!path.extname(relative)) continue;
    const file = path.resolve(artifact,relative);
    const bytes = await readFile(file);
    files.set(file,bytes);
    hashes[relative] = createHash('sha256').update(bytes).digest('hex');
  }
  const mutations = [], errors = [], external = [], sessions = [], requests = [];
  let relay, gateway, app, browser, api;
  let sharedReadWindow;
  // Both users share one IP. Respect the rate budget before starting another workflow.
  async function reserveReadWindow(minimum) {
    if (sharedReadWindow?.remaining < minimum) {
      const delay = sharedReadWindow.resetAt - Date.now() + 250;
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  let held;
  function holdAdmission(path) {
    held={path,received:Promise.withResolvers(),release:Promise.withResolvers(),result:Promise.withResolvers()};
    return held;
  }
  const retainedResponses=new Map();
  function holdUploadResponse(path) {
    assert.ok(!retainedResponses.has(path));
    const probe={attempts:0,committed:Promise.withResolvers()};
    retainedResponses.set(path,probe);
    return probe;
  }
  let stage = 'fixture';
  const sockets = new Set();
  t.after(async () => {
    held?.release.resolve();
    if (stage!=='complete') {
      const pages = browser?.contexts().flatMap(c=>c.pages()) ?? [];
      const observations = await Promise.all(pages.map(page=>page.evaluate(()=>({
        busy:document.querySelector('[data-staff-import-center]')?.getAttribute('aria-busy'),
        activeControl:document.activeElement?.dataset.importReadFocus,
        readerStatus:document.querySelector('[data-import-read-focus="result"]')?.textContent,
        hasReview:Boolean(document.querySelector('[data-import-batch-review]')),
        hasLifecycle:Boolean(document.querySelector('[data-import-lifecycle]'))

      })).catch(()=>null)));
      await writeFile(path.join(evidence,'browser-observation.json'),JSON.stringify({stage,profile,bundleId,observations,errors,requests,mutations},null,2));
    }
    await browser?.close();
    if (gateway?.listening) {
      await new Promise(resolve => {
        gateway.close(resolve);
        for (const socket of sockets) socket.destroy();
      });
    }
    for (const session of sessions) await session.close();
    await app?.close();
    await relay?.close();
    await rm(dir, {recursive:true, force:true});
  });
  const keyPath = path.join(dir, 'key.pem'), certPath = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-keyout',keyPath,'-out',certPath,
    '-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,DNS:ocs.example.invalid,IP:127.0.0.1'], {stdio:'ignore'});
  const key = await readFile(keyPath), cert = await readFile(certPath);
  relay = await createPortalPostgresTlsRelay({upstream, key, cert});
  gateway = https.createServer({key,cert}, async (req,res) => {
    const url = new URL(req.url, 'https://ocs.example.invalid');
    if (url.pathname.startsWith('/v1/')) {
      const started = performance.now();
      const diagnostic = {stage,method:req.method,membershipBound:Object.hasOwn(req.headers,'x-ocs-expected-membership-id'),route:url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':id'),status:null};
      requests.push(diagnostic);
      res.once('close',()=>{
        diagnostic.elapsedMs=Math.round(performance.now()-started);
        diagnostic.delivered=res.writableFinished;
      });
      const delayed = req.method==='POST' && held?.path===url.pathname && !held.entered ? held : null;
      let retainedBody;
      if (delayed) {
        delayed.entered = true;
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        retainedBody = Buffer.concat(chunks);
        delayed.received.resolve();
        await delayed.release.promise;
      }
      const out = request(new URL(req.url,api), {method:req.method,headers:req.headers}, incoming => {
        diagnostic.status=incoming.statusCode;
        const remaining = Number(incoming.headers['x-ratelimit-remaining']);
        const seconds = Number(incoming.headers['x-ratelimit-reset']);
        if (req.method === 'GET' && Number.isFinite(remaining) && Number.isFinite(seconds) && seconds <= 60) {
          sharedReadWindow = { remaining, resetAt: Date.now() + 1000 * seconds };
        }
        if (req.method==='POST' && url.pathname.startsWith(batchUrl) && url.pathname!==batchUrl+'reconcile') {
          mutations.push({path:url.pathname,status:incoming.statusCode,version:req.headers['if-match'],
            keyed:Boolean(req.headers['idempotency-key']),cookie:/(?:^|;\s*)__Host-ocs_session=/.test(req.headers.cookie??''),
            noActorHeader:!Object.hasOwn(req.headers,'x-ocs-demo-actor')});
        }
        const uploadProbe=retainedResponses.get(url.pathname);
        if (req.method==='POST' && uploadProbe) {
          uploadProbe.attempts++;
          if (uploadProbe.attempts===1) {
            // PostgreSQL committed. Keep the response from reaching Staff until this page reloads.
            incoming.resume();
            uploadProbe.committed.resolve(incoming.statusCode);
            return;
          }
        }
        if (delayed) delayed.result.resolve(incoming.statusCode);
        if (res.destroyed) { incoming.resume(); return; }
        res.writeHead(incoming.statusCode,incoming.headers);
        incoming.pipe(res);
      });
      out.on('error', () => {res.writeHead(502);res.end();});
      if (delayed) out.end(retainedBody);
      else req.pipe(out);
      return;
    }
    const relative = url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).slice(1);
    const file = path.resolve(artifact, relative);
    const bytes = files.get(file);
    if (bytes) {
      res.writeHead(200,{'content-type':mime[path.extname(file)]??'application/octet-stream'});
      res.end(bytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  gateway.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', ()=>sockets.delete(socket));
  });
  await new Promise(resolve => gateway.listen(0,'127.0.0.1',resolve));
  const origin = 'https://ocs.example.invalid:'+gateway.address().port;
  app = await createPortalProductionPostgresFixture({admin,upstream,tlsPort:relay.port,certificatePath:certPath,
    publicOrigin:origin, documentRoot:path.join(dir,'private'), allowClaimQuarantine:profile==='staff'});
  api = await app.app.listen({host:'127.0.0.1',port:0});
  const seed = await importReadFixture(t, {existingAgencyId:agencyId,recordCount:0,draftCount:4});
  const [approved,rejected,cancelled,uncertain] = seed.drafts.map(draft=>draft.batch);
  browser = await chromium.launch({executablePath:nativeChromeExecutable(),headless:true,
    args:['--no-first-run','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP ocs.example.invalid 127.0.0.1']});

  async function signIn(principalId,locale='es-ES') {
    stage = "sign in "+locale;
    const session = await createPortalStaffCookieFixture({admin,agencyId,upstream:api,publicOrigin:origin,principalId});
    sessions.push(session);
    const context = await browser.newContext({ignoreHTTPSErrors:true,locale,viewport:{width:1024,height:1000}});
    await session.installBrowserSession(context);
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin===origin || ['blob:','data:'].includes(url.protocol)) return route.continue();
      external.push(url.origin);
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', e=>errors.push(e.message));
    await page.goto(origin);
    if (profile==='mixed') {
      await page.locator('[data-action="skip-onboarding"]').click();
      await page.locator('.app-boot-overlay').waitFor({state:'detached'});
    }
    await page.locator('[data-staff-agency-profile]').waitFor();
    await page.locator('[data-staff-import-open]').click();
    await control(page,'refresh').waitFor();
    stage = 'focus heading '+locale;
    await page.waitForFunction(()=>document.activeElement?.dataset.importReadFocus==='heading');
    return page;
  }
  const owner = await signIn(seed.requester.id);
  const reviewer = await signIn(seed.reviewer.id,profile==='staff'?'en-US':'es-ES');
  assert.notEqual(seed.requester.id,seed.reviewer.id);
  if (profile==='staff') {
    stage = 'validate the selected membership across Staff sessions';
    const mismatch = await owner.evaluate(async ({agencyId,membershipId})=>{
      const response = await fetch('/v1/import-center/batch-summaries',{credentials:'same-origin',headers:{
        accept:'application/json','x-ocs-agency-id':agencyId,'x-ocs-expected-membership-id':membershipId,
      }});
      const body = await response.json();
      return {status:response.status,problem:response.headers.get('content-type')?.startsWith('application/problem+json'),
        detail:body.detail,rows:Object.hasOwn(body,'items')};
    },{agencyId,membershipId:seed.reviewer.membershipId});
    assert.deepEqual(mismatch,{status:401,problem:true,detail:'Verify the active agency membership again.',rows:false});
    const foreign = (await admin.query('SELECT id FROM claims WHERE agency_id <> $1 ORDER BY id LIMIT 1',[agencyId])).rows[0];
    assert.ok(foreign, 'The disposable fixture must contain a claim in a second agency');
    const inaccessible = await owner.evaluate(async ({claimId, agencyId, membershipId}) => {
      const read = async id => {
        const res = await fetch('/v1/claims/'+id,{credentials:'same-origin',headers:{
          accept:'application/json','x-ocs-agency-id':agencyId,'x-ocs-expected-membership-id':membershipId,
        }});
        const body = await res.json();
        return {status:res.status, title:body.title, detail:body.detail, fields:Object.keys(body).sort()};
      };
      return [await read(claimId), await read(crypto.randomUUID())];
    }, {claimId:foreign.id, agencyId, membershipId:seed.requester.membershipId});
    assert.equal(inaccessible[0].status,404);
    assert.deepEqual(inaccessible[0],inaccessible[1]);
    assert.equal(inaccessible[0].fields.includes('claimNumber'),false);
  }
  let multibatchPreview;
  if(profile==='staff'){
    stage='review the second CSV range and reconcile a staged source identity';
    multibatchPreview=await verifyStaffMultibatchPreview(owner,seed.drafts[0],'es',{admin,agencyId});
    const englishPreview=await verifyStaffMultibatchPreview(reviewer,seed.drafts[0],'en',{admin,agencyId});
    assert.deepEqual({...englishPreview,language:'es'},multibatchPreview);
    multibatchPreview.languages=[multibatchPreview.language,englishPreview.language];
  }
  const status = async batch => (await admin.query('SELECT status,version FROM import_batches WHERE agency_id=$1 AND id=$2',[agencyId,batch.id])).rows[0];
  async function action(page,batch,kind,nextStatus,reason) {
    await reserveReadWindow(70);
    stage = 'prepare '+kind;
    await manage(page,batch);
    if (reason) await control(page,'lifecycle-reason').fill(reason);
    const before = await status(batch);
    const count = mutations.length;
    const prepare = control(page,'lifecycle-prepare-'+kind);
    await prepare.focus();
    await page.keyboard.press('Enter');
    const confirm = control(page,'lifecycle-confirm');
    await confirm.waitFor();
    assert.equal(mutations.length,count);
    assert.deepEqual(await status(batch),before);
    if (kind==='approve') {
      const panel = page.locator('[data-import-lifecycle]');
      assert.match(await panel.innerText(),/Mortgage/);
      await page.waitForFunction(()=>document.activeElement?.dataset.importReadFocus==='lifecycle-result');
      if (profile==='mixed') {
        const beforeLanguage = mutations.length;
        await page.locator('[data-staff-interface-language]').click();
        await panel.getByText('Confirm reviewed action',{exact:true}).waitFor();
        await page.locator('[data-staff-interface-language]').click();
        await panel.getByText('Confirmar acción revisada',{exact:true}).waitFor();
        assert.equal(mutations.length,beforeLanguage);
      } else {
        await panel.getByText('Confirm reviewed action',{exact:true}).waitFor();
      }
      for (const width of [320,768,1024,1440]) {
        await page.setViewportSize({width,height:1000});
        const layout = await panel.evaluate(n=>({width:n.clientWidth,scroll:n.scrollWidth,
          doc:document.documentElement.scrollWidth,controls:[...n.querySelectorAll('button')].map(b=>[b.getBoundingClientRect().height,parseFloat(getComputedStyle(b).fontSize)])}));
        assert.ok(layout.doc<=width && layout.scroll<=layout.width && layout.controls.every(([height,size])=>height>=44 && size>=14),JSON.stringify(layout));
        await confirm.scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(evidence,'confirm-approval-'+width+'.png')});
      }
    }
    if (reason) assert.match(await page.locator('[data-import-lifecycle]').innerText(),new RegExp(reason));
    await confirm.click();
    await control(page,'lifecycle-finish').click();
    await control(page,'refresh').waitFor();
    assert.deepEqual(await status(batch),{status:nextStatus,version:before.version+1});
    assert.deepEqual(mutations.slice(count),[{path:batchUrl+batch.id+'/'+(['approve','reject'].includes(kind)?'decision':kind),
      status:200,version:'"'+before.version+'"',keyed:true,cookie:true,noActorHeader:true}]);
  }
  await action(owner,approved,'submit','pending');
  await manage(owner,approved);
  assert.equal(await control(owner,'lifecycle-prepare-approve').count(),0);
  await control(owner,'lifecycle-close').click();
  await action(reviewer,approved,'approve','applied');
  const lineage = async () => (await admin.query('SELECT claim_id,claim_id_snapshot,client_id FROM import_source_records WHERE agency_id=$1 AND batch_id=$2',[agencyId,approved.id])).rows;
  const [applied] = await lineage();
  let claimPanels,linkedClaim;
  const checkLinkedClaim = reversed=>verifyStaffImportLinkedClaim({tab:owner,origin,admin,agencyId,actor:seed.requester,
    batch:approved,sourceRow:seed.drafts[0].rows[0],claim:applied,reversed});
  assert.ok(applied.claim_id && applied.client_id);
  assert.equal(applied.claim_id,applied.claim_id_snapshot);
  if (profile==='staff') {
    await reserveReadWindow(100);
    stage = 'open active claim from import history and recheck withdrawn access';
    linkedClaim=await checkLinkedClaim(false);
    stage = 'read applied claim in the Staff portfolio';
    const portfolio = await owner.context().newPage();
    try {
      portfolio.setDefaultTimeout(12000);
      portfolio.on('pageerror',e=>errors.push(e.message));
      await portfolio.goto(origin);
      await portfolio.locator('[data-staff-portfolio-open]').click();
      const claimNumber = seed.drafts[0].rows[0].claimNumber;
      const search = portfolio.locator('input[type=search]');
      await search.fill(claimNumber);
      await search.press('Enter');
      const row = portfolio.locator('[data-staff-claim-row]').filter({hasText:claimNumber});
      await row.locator('[data-staff-claim-open]').click();
      const summary = portfolio.locator('[data-staff-claim-summary]');
      await summary.waitFor();
      assert.equal(await summary.getAttribute('data-staff-claim-summary'),applied.claim_id);
      assert.ok((await summary.innerText()).includes(claimNumber));
      assert.ok((await summary.innerText()).includes(seed.drafts[0].rows[0].customerName));
      assert.ok((await summary.innerText()).includes(seed.drafts[0].rows[0].lossDate));
      await reserveReadWindow(200);
      stage = 'read persisted task and document panels on the seeded claim';
      claimPanels = await verifyClaimPanels(portfolio,agencyId,seed.requester,app,holdUploadResponse,seed.reviewer.membershipId);
      assert.deepEqual(await status(approved),{status:'applied',version:3});
    } finally {
      await portfolio.close();
    }
  }
  await manage(reviewer,approved);
  assert.equal(await control(reviewer,'lifecycle-prepare-reverse').count(),0);
  await control(reviewer,'lifecycle-close').click();
  await action(owner,approved,'reverse','reversed','Synthetic reversal for the browser test');
  assert.deepEqual(await lineage(),[{claim_id:null,claim_id_snapshot:applied.claim_id,client_id:null}]);
  if(profile==='staff'){
    stage='retire the linked claim after reversal';
    Object.assign(linkedClaim,await checkLinkedClaim(true));
  }
  await action(owner,rejected,'submit','pending');
  await action(reviewer,rejected,'reject','rejected');
  await action(owner,cancelled,'cancel','cancelled');
  assert.equal((await admin.query('SELECT count(*)::int n FROM import_source_records WHERE agency_id=$1 AND batch_id=ANY($2::uuid[])',[agencyId,[rejected.id,cancelled.id]])).rows[0].n,0);
  await reserveReadWindow(100);
  // Hold the original submit before PostgreSQL admission, including across the first tab's reload.
  holdAdmission(batchUrl+uncertain.id+'/submit');
  await manage(owner,uncertain);
  await control(owner,'lifecycle-prepare-submit').click();
  await control(owner,'lifecycle-confirm').click();
  await held.received.promise;
  await owner.reload();
  await owner.locator('[data-staff-agency-profile]').waitFor();
  await owner.locator('[data-staff-import-open]').click();
  await control(owner,'lifecycle-read').click();
  await owner.locator('[data-import-lifecycle]').getByText(/La versión no ha avanzado/).waitFor();
  assert.equal(await control(owner,'lifecycle-retry').count(),0);
  assert.equal(await control(owner,'lifecycle-finish').count(),0);
  assert.deepEqual(await status(uncertain),{status:'draft',version:1});
  const secondOwnerTab = await signIn(seed.requester.id);
  await action(secondOwnerTab,uncertain,'cancel','cancelled');
  await control(owner,'lifecycle-read').click();
  await control(owner,'lifecycle-finish').click();
  await control(owner,'refresh').waitFor();
  held.release.resolve();
  assert.equal(await held.result.promise,412);
  assert.deepEqual(await status(uncertain),{status:'cancelled',version:2});
  assert.equal(mutations.filter(m=>m.path===held.path).length,1);
  let typedMapping,claimWizard,providerConversion;
  if (profile==='staff') {
    await reserveReadWindow(100);
    stage = 'read ClaimWizard operational status and proposal summaries';
    claimWizard = await verifyStaffClaimWizard({page:owner,admin,agencyId,actorId:seed.requester.id,membershipId:seed.requester.membershipId,evidence});
    await reserveReadWindow(100);
    stage = 'convert selected provider rows and recover the committed draft';
    providerConversion=await verifyStaffProviderConversion({page:owner,admin,agencyId,actor:seed.requester,
      clientId:portalPostgresIds.client,holdResponse:holdUploadResponse,evidence});
    await reserveReadWindow(100);
    stage = 'cancel a retained provider conversion before PostgreSQL admission';
    await owner.reload();
    providerConversion.futureFence=await verifyStaffProviderConversion({page:owner,admin,agencyId,actor:seed.requester,
      clientId:portalPostgresIds.client,holdAdmission});
    await reserveReadWindow(120);
    stage='apply and reverse the recovered provider draft with a separate reviewer';
    providerConversion.lifecycle=await verifyConvertedBatchLifecycle({owner,reviewer,requesterActor:seed.requester,
      reviewerActor:seed.reviewer,manage,batchId:providerConversion.batchId,clientId:portalPostgresIds.client,agencyId,admin,evidence});
    await reserveReadWindow(65);
    stage='resolve an omitted source row through a newer independently applied proposal';
    providerConversion.omissionResolution=await verifyProviderOmissionResolution({owner,reviewer,requesterActor:seed.requester,
      reviewerActor:seed.reviewer,admin,agencyId,batchId:providerConversion.batchId,evidence});
    await reserveReadWindow(85);
    stage='record an exception from the explicit provider preview and read its history';
    claimWizard.reviewException=await verifyProviderReviewException({page:owner,admin,agencyId,actor:seed.requester,evidence});
    await reserveReadWindow(95);
    stage='verify an admitted provider exception against an independently applied later proposal';
    claimWizard.exceptionCorrection=await verifyProviderExceptionCorrection({owner,reviewer,requesterActor:seed.requester,
      reviewerActor:seed.reviewer,admin,agencyId,evidence,manage,reserveReadWindow});
    await reserveReadWindow(65);
    stage = 'map typed custom fields and create a reviewed draft';
    await owner.reload();
    await owner.locator('[data-staff-import-open]').click();
    const count = mutations.length;
    typedMapping = await verifyTypedMapping(owner,agencyId,seed.requester.id);
    assert.equal(mutations.length,count);
    await reserveReadWindow(90);
    stage='request the next closed ClaimWizard generation';
    claimWizard.nextGeneration=await verifyProviderGeneration({page:owner,admin,agencyId,evidence});
  }
  if (profile==='staff') {
    const guarded = requests.filter(r=>r.route.startsWith('/v1/import-center/') || r.route==='/v1/agency/custom-fields');
    assert.ok(guarded.length && guarded.every(r=>r.membershipBound), 'Every Staff import and catalog request must retain the selected membership');
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  assert.equal(app.providerCalls,profile==='staff'?1:0);
  stage = 'complete';
  await writeFile(path.join(evidence,'native-writer.json'),JSON.stringify({profile,bundleId,hashes,mutations,typedMapping,claimWizard,providerConversion,linkedClaim,multibatchPreview,claimPanels,otherAgencyClaimHidden:profile==='staff',wrongMembershipReturned401:profile==='staff',distinctCookieSessions:true,reloadHeldBeforeAdmission:true,lateSubmitRejected:412,syntheticOtpDeliveries:app.providerCalls,externalProviderCalls:0,productionEvidence:false},null,2));
});
