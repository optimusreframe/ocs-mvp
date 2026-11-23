import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
const loader=source.match(/async function loadLocalCustomerClaimAssignees\(region,cursor=null\)\{[\s\S]*?\n\}/)?.[0]??'';

function harness(){
  const editor={kind:'claims',id:'new',assigneeRegion:'FL',assigneeMembershipId:'',assignees:[],assigneeCursor:null,assigneeLoading:false,assigneeError:'',assigneeRequest:0};
  const workspace={agencyContext:'agency-A-v1',clientId:'client-A',tab:'claims',editing:editor};
  let allowed=true;let resolveRead;
  const pending=new Promise(resolve=>{resolveRead=resolve});
  const dependencies={
    localCustomerWorkspace:workspace,localApiCanWrite:()=>allowed,localApiDemoActor:()=> 'adjuster-demo',state:{roleDemo:'Adjuster'},
    currentLocalCustomerAgencyContext:()=> 'agency-A-v1',localCustomerRequestContext:{version:4},localClaimCreateRequestSequence:9,
    document:{querySelector:selector=>selector==='.screen.active'?{id:'customer'}:null},
    renderLocalCustomerClaimAssigneeControl(){},renderLocalCustomerWorkspace(){},localCustomerRequest:()=>pending,
    validateClaimAssigneePage:body=>body,mergeClaimAssigneePages:(current,incoming)=>[...current,...incoming],
    readAccessDenied:()=>false,redactLocalCustomerDossierAfterDeniedRead(){throw new Error('unexpected session redaction')},
  };
  return {editor,workspace,dependencies,resolveRead,revoke:()=>{allowed=false}};
}

test('claim assignee choices are discarded when claims.assign is revoked during the read',async()=>{
  assert.notEqual(loader,'','claim assignee loader exists');
  const scenario=harness();
  const run=new Function(...Object.keys(scenario.dependencies),`return (${loader})`)(...Object.values(scenario.dependencies));
  const pending=run('FL');
  assert.equal(scenario.editor.assigneeLoading,true);
  scenario.revoke();
  scenario.resolveRead({body:{region:'FL',items:[{membershipId:'membership-secret-1234',role:'adjuster'}],nextCursor:null}});
  await pending;
  assert.deepEqual(scenario.editor.assignees,[]);
  assert.equal(scenario.editor.assigneeMembershipId,'');
  assert.equal(scenario.editor.assigneeLoading,false);
});

test('a prior-region assignee page cannot overwrite the newest region selection',async()=>{
  const editor={kind:'claims',id:'new',assigneeRegion:'FL',assigneeMembershipId:'',assignees:[],assigneeCursor:null,assigneeLoading:false,assigneeError:'',assigneeRequest:0};
  const workspace={agencyContext:'agency-A-v1',clientId:'client-A',tab:'claims',editing:editor};
  const pendingReads=new Map();
  const dependencies={
    localCustomerWorkspace:workspace,localApiCanWrite:()=>true,localApiDemoActor:()=> 'adjuster-demo',state:{roleDemo:'Adjuster'},
    currentLocalCustomerAgencyContext:()=> 'agency-A-v1',localCustomerRequestContext:{version:4},localClaimCreateRequestSequence:9,
    document:{querySelector:selector=>selector==='.screen.active'?{id:'customer'}:null},
    renderLocalCustomerClaimAssigneeControl(){},renderLocalCustomerWorkspace(){},
    localCustomerRequest:url=>new Promise(resolve=>pendingReads.set(new URL(url,'http://localhost').searchParams.get('region'),resolve)),
    validateClaimAssigneePage:body=>body,mergeClaimAssigneePages:(current,incoming)=>[...current,...incoming],
    readAccessDenied:()=>false,redactLocalCustomerDossierAfterDeniedRead(){throw new Error('unexpected session redaction')},
  };
  const run=new Function(...Object.keys(dependencies),`return (${loader})`)(...Object.values(dependencies));
  const oldRegion=run('FL');
  const newRegion=run('GA');
  pendingReads.get('FL')({body:{region:'FL',items:[{membershipId:'old-region-member',role:'adjuster'}],nextCursor:null}});
  await oldRegion;
  assert.deepEqual(editor.assignees,[]);
  assert.equal(editor.assigneeRegion,'GA');
  assert.equal(editor.assigneeLoading,true);
  pendingReads.get('GA')({body:{region:'GA',items:[{membershipId:'current-region-member',role:'adjuster'}],nextCursor:null}});
  await newRegion;
  assert.deepEqual(editor.assignees,[{membershipId:'current-region-member',role:'adjuster'}]);
  assert.equal(editor.assigneeRegion,'GA');
  assert.equal(editor.assigneeLoading,false);
});
