import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffClaimWorkflow} from './staff-entry-claim-workflow.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared,sharedText} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,reviewerId as clientId,batchId} from './staff-import-center-test-fixture.js';

const option=(key,to,missing=[])=>({key,to,from:'intake',requiredDocumentTypes:['policy'],missingDocumentTypes:missing,ready:!missing.length});
async function setup(t,lang='en'){
  const doc=sourceDocument(lang),target=doc.createElement('div');target.ownerDocument=doc;doc.body.append(target);
  const context={mode:'workspace-unavailable',selectedAgency:{role:'adjuster',agencyId,membershipId}};
  const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const state={caps:['claims.read','claims.write'],writes:[],reads:[],denials:0,epoch:1,
    w:{id:claimId,workflowId:batchId,workflowVersion:37,version:1,stage:'intake',status:'open',
      transitions:[option('review','desk_review'),option('blocked','estimate',['policy']),option('close','closed')]}};
  const summary=()=>({id:claimId,clientId,stage:state.w.stage,version:state.w.version,status:state.w.status});
  const client={readCapabilitiesSnapshot:async()=>({role:'adjuster',accessPolicyVersion:state.epoch,
    accessPolicy:{claimScope:'agency_wide'},capabilities:state.caps}),read:async()=>summary(),readWorkflow:async()=>structuredClone(state.w),
    transition:async(id,version,key,nonce,reason)=>{
      state.writes.push({id,version,key,nonce,reason});
      if(state.denyOnDispatch){state.caps=state.denyOnDispatch;throw Object.assign(Error(),{status:403});}
      if(state.reject){throw Object.assign(Error(),{status:412});}
      if(state.held)throw Error('Lost before admission');
      const closing=key==='close';
      state.w={...state.w,stage:closing?'closed':'desk_review',status:closing?'closed':'open',version:version+1,
        transitions:closing?[{...option('reopen','desk_review'),from:'closed'}]:[]};if(state.lost)throw Error('Lost ack');return summary();
    },claimCommands:()=>({readIntent:async(kind,id,input,key)=>{
      state.reads.push(key);const outcome=state.intent??'committed';return {...input,claimId:id,kind,state:outcome,recordId:outcome==='committed'?id:null};
    },current:async()=>summary(),cancelIntent:async(kind,id,input,key)=>{
      assert.equal(state.intent,'unknown');state.cancelKey=key;
      const outcome=state.raced?'committed':'cancelled';return {...input,claimId:id,kind,state:outcome,recordId:state.raced?id:null};
    }})};
  const mount=()=>mountStaffClaimWorkflow({target,client,claimId,clientId,role:'adjuster',current:()=>true,getContext:()=>context,getStorage:()=>storage,
    t:(es,en)=>lang==='en'?en:es,onSessionExpired:()=>state.denials++,onClaimAccessLost:()=>state.denials++});
  let host=mount();t.after(()=>host.dispose());
  const by=key=>target.querySelectorAll('*').find(n=>Object.hasOwn(n.dataset,key));
  const choice=key=>target.querySelectorAll('*').find(n=>n.dataset.staffWorkflowTransition===key);
  const click=async node=>{assert.ok(node);node.events.click();await ready();};
  const ready=()=>waitShared(()=>by('staffClaimWorkflow').attrs['aria-busy']==='false');
  await ready();return {state,click,by,choice,data,doc,target,ready,async reload(){host.dispose();host=mount();await ready();}};
}

test('open transitions bind both versions, prerequisites and an explicit focused confirmation in ES/EN',async t=>{
  for(const lang of ['en','es']){
    const h=await setup(t,lang);
    assert.equal(h.doc.activeElement,h.by('staffWorkflowHeading'));
    assert.equal(h.by('staffWorkflowHeading').textContent,lang==='es'?'Flujo del expediente':'Claim workflow');
    assert.equal(h.by('staffWorkflowHeading').isConnected,true);
    assert.equal(h.choice('blocked').disabled,true);assert.equal(h.choice('close'),undefined);
    assert.match(sharedText(h.target),/37/);assert.match(sharedText(h.target),/policy/);
    await h.click(h.choice('review'));assert.equal(h.state.writes.length,0);assert.equal(h.doc.activeElement,h.by('staffWorkflowConfirm'));
    await h.click(h.by('staffWorkflowCancel'));assert.equal(h.doc.activeElement,h.choice('review'));
    await h.click(h.choice('review'));const confirm=h.by('staffWorkflowConfirm');confirm.events.click();confirm.events.click();await h.ready();
    assert.equal(h.state.writes.length,1);assert.equal(h.state.writes[0].reason,undefined);
    assert.equal(h.state.writes[0].version,1);assert.equal(h.by('staffWorkflowResult'),h.doc.activeElement);
    assert.equal(h.by('staffWorkflowResult').textContent,lang==='es'?'Cambio de etapa guardado.':'Stage change saved.');
    assert.match(sharedText(h.target),/desk_review/);assert.equal(h.data.size,0);
  }
});
test('stale preflight, write revocation and real 412 retire review and require a fresh selection',async t=>{
  const h=await setup(t);await h.click(h.choice('review'));h.state.w.workflowVersion++;
  await h.click(h.by('staffWorkflowConfirm'));assert.equal(h.state.writes.length,0);
  await h.click(h.by('staffWorkflowRefresh'));await h.click(h.choice('review'));h.state.caps=['claims.read'];
  await h.click(h.by('staffWorkflowConfirm'));assert.equal(h.state.writes.length,0);
  await h.click(h.by('staffWorkflowRefresh'));assert.equal(h.choice('review').disabled,true);
  h.state.caps.push('claims.write');await h.click(h.by('staffWorkflowRefresh'));await h.click(h.choice('review'));h.state.reject=true;
  await h.click(h.by('staffWorkflowConfirm'));assert.equal(h.state.writes.length,1);assert.equal(h.data.size,0);
  await h.click(h.by('staffWorkflowRefresh'));assert.equal(h.choice('review').disabled,false);
  h.state.caps=[];await h.click(h.by('staffWorkflowRefresh'));assert.equal(h.state.denials,1);assert.equal(h.choice('review'),undefined);
});
test('lost acknowledgement survives reload and consults only the original intent under the current command permission',async t=>{
  const h=await setup(t);h.state.lost=true;await h.click(h.choice('review'));await h.click(h.by('staffWorkflowConfirm'));
  assert.equal(h.state.writes.length,1);assert.equal(h.data.size,1);assert.doesNotMatch([...h.data.values()][0],/desk_review|policy/);
  h.state.caps=['claims.read'];await h.reload();assert.equal(h.by('staffWorkflowRecover'),undefined);
  h.state.caps.push('claims.write');await h.reload();await h.click(h.by('staffWorkflowRecover'));
  assert.deepEqual(h.state.reads,[h.state.writes[0].nonce]);assert.equal(h.state.writes.length,1);assert.equal(h.data.size,0);
});
test('only a verified unknown attempt can be fenced after a distinct confirmation; a concurrent commit is recovered',async t=>{
  for(const raced of [false,true]){
    const h=await setup(t);h.state.held=true;await h.click(h.choice('review'));await h.click(h.by('staffWorkflowConfirm'));await h.reload();
    assert.equal(h.by('staffWorkflowPrepareFence'),undefined);
    h.state.intent='legacy';await h.click(h.by('staffWorkflowRecover'));assert.equal(h.by('staffWorkflowPrepareFence'),undefined);
    h.state.intent='unknown';await h.click(h.by('staffWorkflowRecover'));await h.click(h.by('staffWorkflowPrepareFence'));
    assert.equal(h.doc.activeElement,h.by('staffWorkflowConfirmFence'));assert.equal(h.state.cancelKey,undefined);
    await h.click(h.by('staffWorkflowCancelFence'));assert.equal(h.doc.activeElement,h.by('staffWorkflowPrepareFence'));
    await h.click(h.by('staffWorkflowPrepareFence'));h.state.raced=raced;
    if(raced)h.state.w={...h.state.w,stage:'desk_review',version:2,transitions:[]};
    await h.click(h.by('staffWorkflowConfirmFence'));assert.equal(h.state.cancelKey,h.state.writes[0].nonce);
    assert.equal(h.data.size,0);assert.equal(h.state.writes.length,1);assert.match(sharedText(h.target),raced?/verified/:/blocked/);
  }
});
test('post-preflight denial independently rechecks claim read scope and preserves a readable workflow',async t=>{
  for(const readable of [true,false]){
    const h=await setup(t);await h.click(h.choice('review'));
    h.state.denyOnDispatch=readable?['claims.read']:[];
    await h.click(h.by('staffWorkflowConfirm'));
    assert.equal(h.state.writes.length,1);assert.equal(h.state.denials,readable?0:1);
    if(readable){assert.equal(h.choice('review').disabled,true);assert.match(sharedText(h.target),/You can view the workflow/);}
    else assert.equal(h.choice('review'),undefined);
  }
});
test('claim closure and reopening review bind reason, permissions, version and saved status in either language',async t=>{
  for(const lang of ['en','es']){
    const h=await setup(t,lang);
    await h.click(h.by('staffWorkflowClose'));assert.equal(h.state.writes.length,0);
    await h.click(h.by('staffWorkflowConfirm'));assert.equal(h.state.writes[0].reason,undefined);
    assert.equal(h.state.w.status,'closed');assert.equal(h.by('staffWorkflowReopenReason'),undefined);
    h.state.caps.push('claims.reopen');await h.click(h.by('staffWorkflowRefresh'));
    const type=txt=>{const n=h.by('staffWorkflowReopenReason');n.value=txt;n.events.input();};
    type('  ');assert.equal(h.by('staffWorkflowReopen').disabled,true);
    type('x'.repeat(501));assert.equal(h.by('staffWorkflowReopen').disabled,true);
    type(' Nueva evidencia ');await h.click(h.by('staffWorkflowReopen'));
    assert.ok(sharedText(h.target).includes('Nueva evidencia'));assert.equal(h.doc.activeElement,h.by('staffWorkflowConfirm'));
    await h.click(h.by('staffWorkflowCancel'));assert.equal(h.doc.activeElement,h.by('staffWorkflowReopenReason'));
    assert.equal(h.by('staffWorkflowReopen').disabled,true);
    type('Nueva evidencia');await h.click(h.by('staffWorkflowReopen'));h.state.caps.pop();
    await h.click(h.by('staffWorkflowConfirm'));assert.equal(h.state.writes.length,1);
    h.state.caps.push('claims.reopen');await h.click(h.by('staffWorkflowRefresh'));type('Nueva evidencia');
    await h.click(h.by('staffWorkflowReopen'));h.state.lost=true;await h.click(h.by('staffWorkflowConfirm'));
    assert.equal(h.state.writes[1].reason,'Nueva evidencia');assert.equal(h.state.writes[1].version,2);
    assert.equal(h.state.w.status,'open');assert.equal(h.data.size,1);assert.doesNotMatch([...h.data.values()][0],/Nueva evidencia/);
    h.state.caps.pop();await h.reload();assert.equal(h.by('staffWorkflowRecover'),undefined);
    h.state.caps.push('claims.reopen');await h.reload();await h.click(h.by('staffWorkflowRecover'));
    assert.equal(h.state.writes.length,2);assert.deepEqual(h.state.reads,[h.state.writes[1].nonce]);assert.equal(h.data.size,0);
  }
});
test('first reopening rejected with 412 releases the dedicated journal and requires fresh version, reason and confirmation',async t=>{
  const h=await setup(t);
  h.state.caps.push('claims.reopen');await h.click(h.by('staffWorkflowClose'));await h.click(h.by('staffWorkflowConfirm'));
  async function prepareReason(value){
    const reason=h.by('staffWorkflowReopenReason');reason.value=value;reason.events.input();await h.click(h.by('staffWorkflowReopen'));
  }
  await prepareReason('Synthetic initial review');h.state.reject=true;
  await h.click(h.by('staffWorkflowConfirm'));const rejected=h.state.writes.at(-1);
  assert.equal(h.state.w.status,'closed');assert.equal(h.data.size,0);assert.equal(h.by('staffWorkflowConfirm'),undefined);
  h.state.w.version++;h.state.reject=false;await h.click(h.by('staffWorkflowRefresh'));
  assert.equal(h.by('staffWorkflowRecover'),undefined);assert.equal(h.by('staffWorkflowReopenReason').value,'');
  assert.equal(h.by('staffWorkflowReopen').disabled,true);
  await prepareReason('Synthetic new review');assert.equal(h.state.writes.length,2);
  await h.click(h.by('staffWorkflowConfirm'));const accepted=h.state.writes.at(-1);
  assert.notEqual(accepted.nonce,rejected.nonce);assert.equal(accepted.version,rejected.version+1);
  assert.equal(accepted.reason,'Synthetic new review');assert.equal(h.state.w.status,'open');assert.equal(h.data.size,0);
});
