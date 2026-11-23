import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { createWhatsAppAssistantAgencyStorage, filterWhatsAppDemoMessages, isWhatsAppNoteMutationCurrent, localWhatsAppAgentReply } from './whatsapp-assistant-demo.js';
import { refreshAfterClaimNoteSave } from './whatsapp-assistant-runtime.js';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const view=readFileSync(resolve(root,'src/whatsapp-assistant-demo.js'),'utf8');
const app=readFileSync(resolve(root,'src/full-demo.js'),'utf8');
const runtime=readFileSync(resolve(root,'src/whatsapp-assistant-runtime.js'),'utf8');

test('WhatsApp browser storage is agency-scoped and rejects a missing agency',()=>{
  const values=new Map();const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
  const agencyA=createWhatsAppAssistantAgencyStorage(storage,'agency-a'),agencyB=createWhatsAppAssistantAgencyStorage(storage,'agency-b');
  agencyA.setItem('ocs-demo-whatsapp-assistant-v1','{"version":1,"rooms":[]}');
  assert.equal(agencyA.getItem('ocs-demo-whatsapp-assistant-v1'),' {"version":1,"rooms":[]}'.trim());
  assert.equal(agencyB.getItem('ocs-demo-whatsapp-assistant-v1'),null);
  assert.equal(values.has('ocs-demo-whatsapp-assistant-v1:agency-a'),true);
  assert.equal(values.has('ocs-demo-whatsapp-assistant-v1:agency-b'),false);
  assert.throws(()=>createWhatsAppAssistantAgencyStorage(storage,''),/active agency/);
});

test('WhatsApp demo fixtures contain only synthetic references and explicit pending review semantics',()=>{
  assert.match(view,/OCS-DEMO-01482/);
  assert.match(view,/Carrier confirmó que el cheque de demostración va en camino/);
  assert.match(runtime,/no se consultó WhatsApp ni se llamó un modelo/);
  assert.match(view,/No se notifica ningún grupo real/);
  assert.doesNotMatch(view,/api\.whatsapp|graph\.facebook|api\.claude\.ai/i);
});

test('WhatsApp group search and status filters compose over the local messages',()=>{
  const messages=[
    {sender:'Maya',kind:'Cheque pendiente',body:'Cheque de ejemplo',claimReference:'OCS-DEMO-1',handled:false},
    {sender:'Leo',kind:'Tarea sugerida',body:'Factura recibida',claimReference:'OCS-DEMO-2',handled:true},
  ];
  assert.equal(filterWhatsAppDemoMessages(messages).length,2);
  assert.equal(filterWhatsAppDemoMessages(messages,{filter:'open'}).length,1);
  assert.equal(filterWhatsAppDemoMessages(messages,{filter:'handled'}).length,1);
  assert.equal(filterWhatsAppDemoMessages(messages,{query:'factura'}).length,1);
  assert.equal(filterWhatsAppDemoMessages(messages,{filter:'open',query:'OCS-DEMO-2'}).length,0);
});

test('local rules respond bilingually to check notices without claiming payment or receipt',()=>{
  const spanish=localWhatsAppAgentReply('Llegó un aviso sobre cheque pendiente',{claimReference:'OCS-DEMO-01482'});
  const english=localWhatsAppAgentReply('Carrier check notice',{language:'en',claimReference:'OCS-DEMO-01482'});
  assert.match(spanish,/posible aviso de cheque pendiente/);
  assert.match(spanish,/no confirma cheque, fondos ni pago/);
  assert.match(english,/possible pending check notice/);
  assert.match(english,/does not confirm a check, funds, or payment/);
});

test('a demo check notice can be reviewed and saved as an internal claim note under notes.write',()=>{
  assert.match(view,/Preparar nota para expediente/);
  assert.match(view,/data-waNoteForm/);
  assert.match(view,/waNoteClaim/);
  assert.match(view,/No hay claims autorizados para guardar esta nota/);
  assert.match(view,/verifica el contenido antes de guardar/);
  assert.match(view,/no confirma cheque, fondos ni pago/);
  assert.match(view,/idempotencyKey:crypto\.randomUUID\(\)/);
  assert.match(view,/onCreateClaimNote\(\{claimId,title,body,idempotencyKey\}\)/);
  assert.match(runtime,/hasCapability\?\.\('notes\.write'\).*hasCapability\?\.\('claims\.read'\).*canWrite\?\.\('notes\.write'\)/);
  assert.match(runtime,/\/v1\/claims\/\$\{encodeURIComponent\(claimId\)\}\/notes/);
  assert.match(runtime,/classification:'internal'/);
  assert.match(runtime,/idempotency-key':idempotencyKey/);
  assert.match(runtime,/canWrite\?\.\('notes\.write'\)/);
  assert.match(readFileSync(resolve(root,'server/app.js'),'utf8'),/app\.post\('\/v1\/claims\/:claimId\/notes'/);
});

test('claim note reads and writes discard late work after the agency, actor, or role changes',()=>{
  const operation={sequence:4,agencyId:'agency-a',actor:'actor-a',role:'Admin'};
  const sameContext={currentSequence:4,activeAgencyId:'agency-a',currentActor:'actor-a',currentRole:'Admin'};
  assert.equal(isWhatsAppNoteMutationCurrent({...operation,...sameContext}),true);
  assert.equal(isWhatsAppNoteMutationCurrent({...operation,...sameContext,activeAgencyId:'agency-b'}),false);
  assert.equal(isWhatsAppNoteMutationCurrent({...operation,...sameContext,currentActor:'actor-b'}),false);
  assert.equal(isWhatsAppNoteMutationCurrent({...operation,...sameContext,currentRole:'Adjuster'}),false);
  assert.equal(isWhatsAppNoteMutationCurrent({...operation,...sameContext,currentSequence:5}),false);
  assert.match(view,/noteOperationIsCurrent=\(sequence,agencyId,actor,role\)=>isWhatsAppNoteMutationCurrent/);
  assert.match(view,/currentNoteContextKey=\(\)=>`\$\{activeAgencyId\}.*\$\{context\.actor\|\|''\}.*\$\{context\.role\|\|''\}/);
  assert.match(view,/if\(state\.draft\?\.type==='claim-note'\)state\.draft=null/);
  assert.match(view,/if\(!noteOperationIsCurrent\(operation,operationAgency,operationActor,operationRole\)\)return/);
  assert.match(view,/setAgency\(nextAgencyId\)\{if\(nextAgencyId===activeAgencyId\)return;noteMutationSequence\+\+/);
  assert.match(runtime,/role,language,actor,claims,localOnly:!apiReady/);
});

test('a saved WhatsApp claim note invalidates and reloads the matching claim notes/activity projection only in its tenant',()=>{
  assert.equal(refreshAfterClaimNoteSave(()=>{},{}),false);
  assert.equal(refreshAfterClaimNoteSave(()=>{throw new Error('synthetic projection failure')},{}),true);
  assert.match(runtime,/refreshAfterClaimNoteSave\(onClaimNoteSaved,\{agencyId,claimId,noteId:result\.body\?\.id\}\)/);
  assert.match(runtime,/return \{\.\.\.result\.body,localProjectionRefreshFailed\}/);
  assert.match(view,/Note saved to the claim file, but this view did not refresh/);
  assert.match(app,/onClaimNoteSaved:invalidateWhatsAppClaimNoteReadModels/);
  assert.match(app,/function invalidateWhatsAppClaimNoteReadModels\(\{agencyId,claimId\}=\{\}\)\{const currentAgencyId=.*agencyId!==currentAgencyId.*detail\.claimId!==claimId/);
  assert.match(app,/invalidateLocalClaimLinkedReadModels\(\{agencyId,clientId,claimId,kind:'notes'\}\)/);
  assert.match(app,/\['notes','activity'\]\.includes\(detail\.tab\).*loadLocalClaimLinkedDetail\(claimId,detail\.tab\)/);
});

test('local chat replies and draft proposals stay browser-local unless the local API approves an internal task draft',()=>{
  assert.match(view,/storage\?\.setItem\(STORAGE_KEY,JSON\.stringify\(state\)\)/);
  assert.match(view,/ocs-demo-whatsapp-assistant-v1/);
  assert.match(view,/setAgency\(nextAgencyId\)/);
  assert.match(runtime,/setAgency\(agencyId\)/);
  assert.match(runtime,/Nada se envió a WhatsApp/);
  assert.match(view,/no creó una tarea ni salió del navegador/);
  assert.match(view,/approved_demo/);
  assert.match(view,/Aprobada localmente · pendiente de aplicar/);
  assert.match(view,/Abrir Tasks demo/);
  assert.match(view,/onApplyLocalTaskProposal/);
  const taskProposal=readFileSync(resolve(root,'src/whatsapp-task-proposal.js'),'utf8');
  assert.match(taskProposal,/assistantProposalId/);
  assert.match(runtime,/actionScope:'internalTask'/);
  assert.match(runtime,/onCreateTaskProposal:apiCanDraft\?/);
  assert.match(runtime,/canApplyLocalTaskProposal=Boolean\(!apiReady&&role==='Admin'.*tasks\.read/);
  assert.match(runtime,/onApplyLocalTaskProposal:canApplyLocalTaskProposal\?/);
  assert.match(runtime,/Borrador sugerido por el agente sintético del grupo/);
  assert.match(view,/propuestas API esperan revisión independiente en Aprobaciones/);
  assert.match(runtime,/approvals\.view='proposals'/);
});

test('local approval applies an idempotent task to the agency-scoped Tasks demo', async()=>{
  const proposal=await readFileSync(resolve(root,'src/whatsapp-task-proposal.js'),'utf8');
  assert.match(proposal,/proposal\.status !== 'approved_demo'/);
  assert.match(proposal,/assistantProposalId === proposal\.id/);
  assert.match(app,/applyWhatsAppTaskProposalToBoard\(proposal\)/);
  assert.match(app,/readBrowserDemoTasks\(\)/);
  assert.match(app,/commitTaskDemoSnapshot\(before,result\.tasks/);
  assert.match(app,/localTasksIndex\.browserDemo=true;localTasksIndex\.browserItems=commit\.items/);
  assert.match(app,/Propuesta de WhatsApp aplicada; la tarea está en la demo local de Tasks/);
  assert.match(app,/localWhatsAppTaskProposalApplierForDemo=applyWhatsAppTaskProposalToBoard/);
  assert.match(view,/proposal\.status='applied_demo'/);
  assert.match(view,/Tarea ficticia .* creada en Tasks/);
});

test('the WhatsApp workspace loads only after entering the existing calls and SMS module',()=>{
  assert.match(app,/import\('\.\/whatsapp-assistant-runtime\.js'\)/);
  assert.match(runtime,/import\('\.\/whatsapp-assistant-demo\.js'\)/);
  assert.match(app,/event\.detail\?\.id==='phone'.*void renderLocalWhatsAppAssistant\(\)/);
  assert.doesNotMatch(app,/^import .*whatsapp-assistant-(?:demo|runtime)\.js/m);
  assert.match(runtime,/data-whatsapp-assistant-jump/);
});

test('role demo controls restrict posting and internal task proposals',()=>{
  assert.match(runtime,/canNotify:\['Admin','Adjuster','Assistant'\]\.includes\(role\)/);
  assert.match(runtime,/roleCanDraft=\['Admin','Adjuster','Assistant'\]\.includes\(role\)/);
  assert.match(view,/Tu rol demo puede revisar, pero no publicar mensajes/);
  assert.match(view,/if\(!context\.canNotify\)\{state\.status=/);
});
