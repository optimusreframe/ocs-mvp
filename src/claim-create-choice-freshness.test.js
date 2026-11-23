import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
const loader=source.match(/async function loadMoreLocalClaimEntityChoices\(kind\)\{[\s\S]*?\n\}/)?.[0]??'';
const policyholderLoader=source.match(/async function loadMoreLocalClaimPolicyholders\(\)\{[\s\S]*?\n\}/)?.[0]??'';

test('claim property and policy choice pages do not replace refreshed lists after leaving the claim form',async()=>{
  assert.notEqual(loader,'','claim relationship choice pager exists');
  for(const kind of ['properties','policies']){
    const editor={kind:'claims',id:'new',selectedPropertyId:'property-selected',selectedPolicyId:'policy-selected',selectedPolicyholderIds:[]};
    const originalPage={items:[{id:`${kind}-old-first`}],nextCursor:`${kind}-old-cursor`};
    const refreshedPage={items:[{id:`${kind}-fresh-first`}],nextCursor:`${kind}-fresh-cursor`};
    const workspace={agencyContext:'agency-A-v1',clientId:'client-A',tab:'claims',editing:editor,data:{[kind]:{body:originalPage}}};
    let resolvePage;
    const pendingPage=new Promise(resolve=>{resolvePage=resolve});
    const dependencies={
      localCustomerWorkspace:workspace,localCustomerRequestContext:{version:3},localClaimCreateRequestSequence:7,
      localApiDemoActor:()=> 'adjuster-demo',state:{roleDemo:'Adjuster'},currentLocalCustomerAgencyContext:()=> 'agency-A-v1',
      document:{querySelector:selector=>selector==='.screen.active'?{id:'customer'}:{elements:{propertyId:{value:'property-selected'},policyId:{value:'policy-selected'},policyholderIds:{selectedOptions:[]}}}},renderLocalCustomerWorkspace(){},localCustomerRequest:()=>pendingPage,
    };
    const run=new Function(...Object.keys(dependencies),`return (${loader})`)(...Object.values(dependencies));
    const loading=run(kind);
    assert.equal(editor[`${kind}MoreBusy`],true,`${kind}: cursor request starts against its original page`);
    workspace.tab='properties';
    workspace.data[kind]={body:refreshedPage};
    resolvePage({body:{items:[{id:`${kind}-late-page`}],nextCursor:null}});
    await loading;
    assert.equal(workspace.data[kind].body,refreshedPage,`${kind}: the late cursor page must not replace the refreshed first page`);
    assert.deepEqual(workspace.data[kind].body.items.map(item=>item.id),[`${kind}-fresh-first`]);
    assert.equal(editor[`${kind}MoreBusy`],false,`${kind}: leaving the form must release its loading state`);
  }
});

test('claim policyholder choice page does not restore an old cursor after navigating away',async()=>{
  assert.notEqual(policyholderLoader,'','claim policyholder pager exists');
  const editor={kind:'claims',id:'new',selectedPolicyholderIds:['holder-selected']};
  const originalPage={items:[{id:'holder-old-first'}],nextCursor:'holder-old-cursor'};
  const refreshedPage={items:[{id:'holder-fresh-first'}],nextCursor:'holder-fresh-cursor'};
  const workspace={agencyContext:'agency-A-v1',clientId:'client-A',tab:'claims',editing:editor,data:{policyholders:{body:originalPage}}};
  let resolvePage;
  const pendingPage=new Promise(resolve=>{resolvePage=resolve});
  const dependencies={
    localCustomerWorkspace:workspace,localCustomerRequestContext:{version:3},localClaimCreateRequestSequence:7,
    localApiDemoActor:()=> 'adjuster-demo',state:{roleDemo:'Adjuster'},currentLocalCustomerAgencyContext:()=> 'agency-A-v1',
    document:{querySelector:selector=>selector==='.screen.active'?{id:'customer'}:{selectedOptions:[]}},renderLocalCustomerWorkspace(){},localCustomerRequest:()=>pendingPage,
  };
  const run=new Function(...Object.keys(dependencies),`return (${policyholderLoader})`)(...Object.values(dependencies));
  const loading=run();
  assert.equal(editor.policyholderMoreBusy,true);
  workspace.tab='profile';
  workspace.data.policyholders={body:refreshedPage};
  resolvePage({body:{items:[{id:'holder-late-page'}],nextCursor:null}});
  await loading;
  assert.equal(workspace.data.policyholders.body,refreshedPage);
  assert.deepEqual(workspace.data.policyholders.body.items.map(item=>item.id),['holder-fresh-first']);
  assert.equal(editor.policyholderMoreBusy,false);
});
