import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {foreignAgency} from './staff-home-browser-pg-data.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);

test('Dedicated portfolio applies membership scope to search, status and later pages through opening and returning to the selected claim',{timeout:90000},async t=>{
  const {page,session,origin,bundle,hashes,events,errors,external,fixture,holdRead}=await createStaffBrowserFixture(t,evidence);
  const supervisor=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin});
  t.after(()=>supervisor.close());
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await admin.query("UPDATE agency_access_policies SET claim_scope='assigned_or_created',client_contact_visibility='hidden',mortgage_visibility='hidden',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  const q='SYN-PORTFOLIO-PAGE',restricted='private-portfolio@example.invalid',lender='Synthetic restricted portfolio lender';
  await admin.query('UPDATE clients SET email=$2 WHERE id=$1',[ids.client,restricted]);
  await admin.query(`INSERT INTO property_mortgages(id,agency_id,property_id,lender_name,loan_status,escrow_status,status,created_by)
    SELECT gen_random_uuid(),agency_id,property_id,$3,'unknown','unknown','active',$4 FROM claims WHERE agency_id=$1 AND id=$2`,[ids.agency,ids.claim,lender,session.principalId]);
  async function seed(agency,claim,actor,assignee,prefix,n,status='open'){
    const rows=await admin.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,assignee_membership_id,created_by,claim_number,updated_at)
      SELECT gen_random_uuid(),c.agency_id,c.client_id,c.property_id,c.policy_id,c.loss_type,c.loss_date,c.region,
      CASE WHEN $7='closed' THEN 'closed' ELSE c.stage END,$7,c.workflow_id,c.workflow_version,$4,$3,$5||lpad(i::text,3,'0'),
      now()-i*interval '1 minute' FROM claims c CROSS JOIN generate_series(1,$6::int)i WHERE c.agency_id=$1 AND c.id=$2
      RETURNING id,claim_number`,[agency,claim,actor,assignee,prefix,n,status]);
    return rows.rows.map(r=>r.id);
  }
  const visible=await seed(ids.agency,ids.claim,session.principalId,session.membershipId,q+'-R-',26);
  const [outside]=await seed(ids.agency,ids.claim,supervisor.principalId,supervisor.membershipId,q+'-OTHER-',1);
  const [closed]=await seed(ids.agency,ids.claim,session.principalId,session.membershipId,q+'-CLOSED-',1,'closed');
  const foreign=(await admin.query('SELECT c.id,m.user_id,m.id AS member FROM claims c JOIN memberships m ON m.agency_id=c.agency_id WHERE c.agency_id=$1 LIMIT 1',[foreignAgency])).rows[0];
  const [away]=await seed(foreignAgency,foreign.id,foreign.user_id,foreign.member,q+'-FOREIGN-',1);
  const snapshot=()=>admin.query('SELECT to_jsonb(c) AS data FROM claims c WHERE agency_id=ANY($1::uuid[]) ORDER BY id',[[ids.agency,foreignAgency]]);
  const baseline=(await snapshot()).rows;
  const press=async l=>{await l.focus();await l.press('Enter');};
  const button=label=>page.getByRole('button',{name:label,exact:true}),search=page.locator('input[type=search][name=q]'),filter=page.locator('[data-staff-portfolio-status]');
  const row=id=>page.locator('[data-staff-claim-open="'+id+'"]');
  const load=(status,cursor=null)=>page.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname==='/v1/claims'&&u.searchParams.get('q')===q&&u.searchParams.get('status')===status&&u.searchParams.get('cursor')===cursor;});
  const pageKeys=['customFieldColumns','items','nextCursor'];
  const itemKeys=['assigneeMembershipId','claimNumber','clientId','clientName','createdAt','customFields','id','lossDate','lossType','policyId','policyholderIds','propertyId','region','stage','status','version'];
  const projection={requested:true,requestValue:'',itemValuesEmpty:true,catalogColumns:0};
  async function payload(promise){
    const r=await promise;assert.equal(r.status(),200);const requestUrl=new URL(r.url());
    assert.equal(requestUrl.searchParams.has('customFields'),true,'the portfolio reader explicitly requests an empty custom-field projection');
    assert.equal(requestUrl.searchParams.get('customFields'),'');
    const body=await r.json();assert.deepEqual(Object.keys(body).sort(),pageKeys);
    assert.deepEqual(body.customFieldColumns,[],'no custom-field column is part of this projection');
    for(const item of body.items){
      assert.deepEqual(Object.keys(item).sort(),itemKeys,'the paginated row contains only the closed claim-list projection');
      assert.deepEqual(item.customFields,{},'an empty projection must not expose nested custom-field values');
      assert.ok(!Object.keys(item).some(k=>/email|phone|mortgage/i.test(k)));
      assert.ok(![restricted,lender].some(s=>JSON.stringify(item).includes(s)));
    }
    assert.ok(!body.items.some(i=>i.id===away));return body;
  }
  const results=[];let priorCursor;
  await page.goto(origin);
  for(const [actor,expected] of [[session,visible],[supervisor,[...visible,outside]]]){
    if(actor===supervisor){await actor.installBrowserSession(page.context());await page.reload();}
    await press(page.locator('[data-staff-portfolio-open]'));await search.fill(q);
    const firstRequest=load('open');await filter.selectOption('open');const first=await payload(firstRequest);
    assert.equal(first.items.length,25);assert.ok(first.nextCursor);
    if(priorCursor){
      const mismatch=await actor.request('/v1/claims?'+new URLSearchParams({q,status:'open',sort:'updated_desc',limit:'25',cursor:priorCursor}));
      assert.equal(mismatch.status,400);assert.equal(Object.hasOwn(await mismatch.json(),'items'),false);
    }
    priorCursor=first.nextCursor;await row(first.items[0].id).waitFor();
    const secondRequest=load('open',first.nextCursor);await press(button('Página siguiente'));const second=await payload(secondRequest);
    const listed=[...first.items,...second.items].map(r=>r.id);assert.deepEqual([...listed].sort(),[...expected].sort());assert.equal(second.nextCursor,null);
    const selected=second.items[0];const detail=page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/claims/'+selected.id+'/summary');
    await press(row(selected.id));assert.equal((await detail).status(),200);await page.locator('[data-staff-claim-summary="'+selected.id+'"]').waitFor();
    const back=load('open',first.nextCursor);await press(page.locator('[data-staff-claim-back-portfolio]'));const returned=await payload(back);
    assert.deepEqual(returned.items.map(r=>r.id),second.items.map(r=>r.id));await row(selected.id).waitFor();assert.equal(await search.inputValue(),q);assert.equal(await filter.inputValue(),'open');
    const previousAction=actor===session?await row(selected.id).elementHandle():null;
    const display=await page.locator('body').innerText();assert.ok(![restricted,lender].some(s=>display.includes(s)));assert.ok(!display.includes(q+'-FOREIGN-'));
    const closedRequest=load('closed');await filter.selectOption('closed');assert.deepEqual((await payload(closedRequest)).items.map(r=>r.id),[closed]);await row(closed).waitFor();
    assert.equal((await actor.request('/v1/claims/'+away+'/summary')).status,404);
    if(actor===session){
      assert.equal((await actor.request('/v1/claims/'+outside+'/summary')).status,404);
      const reload=load('open');await filter.selectOption('open');const fresh=await payload(reload);
      await row(fresh.items[0].id).waitFor();
      const held=holdRead('/v1/claims'),delayed=load('open',fresh.nextCursor);
      await press(button('Página siguiente'));assert.equal(await held.received,200);
      try{
        assert.equal(await page.locator('[data-staff-claim-open]').count(),0);
        await page.evaluate(()=>{
          const findRows=node=>node.nodeType===1&&(node.matches('[data-staff-claim-row],[data-staff-claim-open]')||node.querySelector('[data-staff-claim-row],[data-staff-claim-open]'));
          window.observedRevokedRows=0;
          window.portfolioObserver=new MutationObserver(records=>{
            for(const record of records)for(const node of record.addedNodes)if(findRows(node))window.observedRevokedRows++;
          });
          window.portfolioObserver.observe(document.body,{childList:true,subtree:true});
        });
        const changed=await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(capabilities,'claims.read'),version=version+1 WHERE agency_id=$1 AND role='adjuster' RETURNING capabilities",[ids.agency]);
        assert.equal(changed.rowCount,1);assert.ok(!changed.rows[0].capabilities.includes('claims.read'));
      }finally{held.release();}
      const retained=await payload(delayed);
      assert.deepEqual(retained.items.map(item=>item.id),[selected.id]);
      await page.getByText('No se pudo verificar el acceso a estos expedientes. Vuelve a buscar.',{exact:true}).waitFor();
      const afterRevocation=events.length;
      await previousAction.evaluate(node=>node.click());
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert.equal(await page.evaluate(()=>{window.portfolioObserver.disconnect();return window.observedRevokedRows;}),0);
      assert.equal(await page.locator('[data-staff-claim-row],[data-staff-claim-open],[data-staff-claim-summary]').count(),0);
      assert.ok(!(await page.locator('body').innerText()).includes(selected.claimNumber));assert.equal(events.length,afterRevocation);
      assert.equal((await actor.request('/v1/claims/'+selected.id+'/summary')).status,403);
    }
    else assert.equal((await actor.request('/v1/claims/'+outside+'/summary')).status,200);
    results.push({role:actor===session?'adjuster':'agency_admin',first:first.items.length,second:second.items.length,returned:returned.items.length,closed:1});
  }
  assert.deepEqual((await snapshot()).rows,baseline);assert.ok(events.every(e=>e.method==='GET'));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(fixture.providerCalls,0);
  await writeFile(path.join(evidence,'portfolio-pagination-verified.json'),JSON.stringify({bundle,hashes,results,projection,foreignClaimDenied:true,restrictedContactExcluded:true,
    emailPhoneMortgageAndNestedCustomValuesExcluded:true,scopeAndPageRetained:true,authorizedContinuationStatus:200,claimsReadRevokedBeforeDelivery:true,revokedRowsRendered:0,retiredActionInert:true,freshDetailAccess:403,reads:events.length,writes:0,providerCalls:0,viewport:320},null,2));
});
