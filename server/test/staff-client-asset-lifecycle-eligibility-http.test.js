import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {admin,fixture} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {seedMaintenanceAssets} from './staff-client-asset-maintenance-fixture.js';
async function setup(t,options){
  const h=await fixture(t,{seedViews:false,existingAgencyId:ids.agency}),a=await seedMaintenanceAssets(h.actors['admin-a'].id,options);
  const patch=async(path,version,payload,status=200)=>{
    const {r}=await h.request('PATCH',path,{who:'admin-a',payload,headers:{'idempotency-key':randomUUID(),'if-match':'"'+version+'"'}});
    assert.equal(r.statusCode,status,r.body);
  };
  return {h,a,patch,property:'/v1/properties/'+a.property,policy:'/v1/policies/'+a.policy,holder:'/v1/clients/'+a.customer+'/policyholders/'+a.holder};
}
test('Open claim, active mortgage and active policy independently protect their property; archived property protects policy reactivation',async t=>{
  const {h,a,property,policy,patch}=await setup(t,{claimStatus:'open'});
  const mortgage=randomUUID();
  async function rejected(path,version,desired,id){
    const before=await admin.query('SELECT event_type,changes FROM audit_events WHERE object_id=$1 ORDER BY id',[id]);
    await patch(path,version,{status:desired},409);
    assert.deepEqual((await admin.query('SELECT event_type,changes FROM audit_events WHERE object_id=$1 ORDER BY id',[id])).rows,before.rows);
    const {r}=await h.get(path,'admin-a');assert.equal(r.json().version,version);
  }
  await rejected(property,1,'archived',a.property);
  await patch(policy,1,{status:'archived'});await rejected(property,1,'archived',a.property);
  await admin.query("UPDATE claims SET status='closed' WHERE id=$1",[a.claim]);
  await admin.query("INSERT INTO property_mortgages(id,agency_id,property_id,lender_name,created_by) VALUES($1,$2,$3,'Synthetic blocker',$4)",[mortgage,ids.agency,a.property,h.actors['admin-a'].id]);
  await rejected(property,1,'archived',a.property);
  await patch(property+'/mortgages/'+mortgage,1,{status:'archived'});await patch(policy,2,{status:'active'});await rejected(property,1,'archived',a.property);
  await patch(policy,3,{status:'archived'});await patch(property,1,{status:'archived'});
  await rejected(policy,4,'active',a.policy);await patch(property,2,{status:'active'});await patch(policy,4,{status:'active'});
  assert.deepEqual((await admin.query('SELECT client_id,property_id,policy_id FROM claims WHERE id=$1',[a.claim])).rows,[{client_id:a.customer,property_id:a.property,policy_id:a.policy}]);
});
for(const mode of ['claim_zip','contact_zip_last_name'])test('Portal '+mode+' reevaluates current ZIP, active property and reviewed holder without sending a challenge',async t=>{
  const {h,a,property,policy,holder,patch}=await setup(t);
  async function counts(){return (await admin.query(`SELECT (SELECT count(*) FROM policyholder_portal_stepup_challenges WHERE agency_id=$1) AS challenges,(SELECT count(*) FROM portal_delivery_outbox WHERE agency_id=$1) AS deliveries`,[ids.agency])).rows[0];}
  const before=await counts();
  async function probe(zipCode,expected,lastName='Early'){
    const payload=mode==='claim_zip'?{method:mode,zipCode,claimNumber:a.claimNumber}:{method:mode,zipCode,contact:a.email,lastName};
    const r=await h.app.inject({method:'POST',url:'/v1/auth/portal/login/'+ids.agency,headers:{origin:'http://localhost:80'},payload});
    assert.equal(r.statusCode,expected,r.body);assert.match(r.headers['cache-control'],/no-store/);
    if(expected===200){assert.equal(r.json().channelSelectionRequired,true);assert.equal(r.json().externalServices,false);assert.equal(r.headers['set-cookie'],undefined);}
  }
  await probe('32801',200);await patch(property,1,{postalCode:'33101'});await probe('32801',401);await probe('33101',200);
  if(mode==='contact_zip_last_name'){await patch(holder,1,{displayName:'Synthetic · Later'});await probe('33101',401);await probe('33101',200,'Later');}
  const latest=mode==='contact_zip_last_name'?'Later':'Early';
  await patch(policy,1,{status:'archived'});await patch(property,2,{status:'archived'});await probe('33101',401,latest);
  await patch(property,3,{status:'active'});await probe('33101',200,latest);assert.deepEqual(await counts(),before);
});
