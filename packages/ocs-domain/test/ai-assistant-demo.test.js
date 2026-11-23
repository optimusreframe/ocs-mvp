import assert from 'node:assert/strict';
import test from 'node:test';
import { answerAssistantDemoPrompt, answerAssistantDemoReadQuery, assistantDemoCopy, classifyAssistantDemoIntent, classifyAssistantDemoQueryFilters, classifyAssistantDemoQueryTarget, validateAssistantDemoPrompt } from '../src/ai-assistant-demo.js';

test('assistant demo prompt is bounded, trimmed, and rejects empty or non-text input', () => {
  assert.deepEqual(validateAssistantDemoPrompt('  '), { ok: false, reason: 'empty' });
  assert.deepEqual(validateAssistantDemoPrompt(null), { ok: false, reason: 'invalid' });
  assert.deepEqual(validateAssistantDemoPrompt('x'.repeat(501)), { ok: false, reason: 'too_long' });
  assert.deepEqual(validateAssistantDemoPrompt('  Where are the documents?  '), { ok: true, prompt: 'Where are the documents?' });
});

test('assistant separates authorized read queries from explicit human-review proposals', () => {
  assert.equal(classifyAssistantDemoIntent('What is the latest claim update?'), 'search');
  assert.equal(classifyAssistantDemoIntent('How do I reconcile this payment in the read-only sheet?'), 'search');
  assert.equal(classifyAssistantDemoIntent('Create a task to request photos'), 'internalTask');
  assert.equal(classifyAssistantDemoIntent('Draft an email asking for photos'), 'emailDraft');
  assert.equal(classifyAssistantDemoIntent('Draft an SMS asking for photos'), 'smsDraft');
  assert.equal(classifyAssistantDemoIntent('Create a call note for the client'), 'callNote');
  assert.equal(classifyAssistantDemoIntent('Generate a claim letter'), 'documentGeneration');
  assert.equal(classifyAssistantDemoIntent('Prepare a signature packet'), 'signaturePacket');
  assert.equal(classifyAssistantDemoIntent('Change the claim workflow'), 'workflowChange');
  assert.equal(classifyAssistantDemoIntent('Publish an update to the portal'), 'portalPublish');
  assert.equal(classifyAssistantDemoIntent('Issue a payment to the client'), 'financialChange');
  assert.equal(classifyAssistantDemoIntent('Emitir cheque para el cliente'), 'financialChange');
});

test('assistant answers never imply that a provider, finance action, or external delivery ran', () => {
  assert.match(answerAssistantDemoPrompt('What is next?', 'search'), /datos sintéticos autorizados/);
  assert.match(answerAssistantDemoPrompt('Create a task', 'internalTask'), /persona la revise y apruebe/);
  assert.match(answerAssistantDemoPrompt('Draft an email', 'emailDraft'), /Nada se envía/);
  assert.match(answerAssistantDemoPrompt('Draft an SMS', 'smsDraft'), /No se envía/);
  assert.match(answerAssistantDemoPrompt('Prepare a signature packet', 'signaturePacket'), /No se crea un sobre legal/);
  assert.match(answerAssistantDemoPrompt('Publish an update', 'portalPublish'), /No se publica/);
  assert.match(answerAssistantDemoPrompt('Issue payment', 'financialChange'), /no ejecuta ni prepara cambios financieros/);
  assert.match(answerAssistantDemoPrompt('How reconcile payment?', 'search'), /solo lectura/);
});

test('assistant responses, errors and controls follow the selected Spanish or English locale', () => {
  assert.match(answerAssistantDemoPrompt('What is next?', 'search', 'en'), /synthetic client and claim data/);
  assert.match(answerAssistantDemoPrompt('¿Qué sigue?', 'search', 'es'), /datos sintéticos autorizados/);
  assert.match(answerAssistantDemoPrompt('Draft an email', 'emailDraft', 'en'), /Nothing is sent/);
  assert.match(answerAssistantDemoPrompt('Redacta un correo', 'emailDraft', 'es'), /Nada se envía/);
  assert.equal(assistantDemoCopy('persistenceFailed', 'en'), 'The response was not saved locally. Check available browser storage and try again.');
  assert.equal(assistantDemoCopy('persistenceFailed', 'es'), 'No se guardó en el almacenamiento local. Revisa el espacio disponible e inténtalo de nuevo.');
  assert.equal(assistantDemoCopy('review', 'en'), 'Send proposal for human review');
  assert.equal(assistantDemoCopy('review', 'es'), 'Enviar propuesta a revisión humana');
});

test('assistant read queries choose only the requested tenant API record family', () => {
  assert.equal(classifyAssistantDemoQueryTarget('Show my open tasks'), 'tasks');
  assert.equal(classifyAssistantDemoQueryTarget('Busca el claim de viento'), 'claims');
  assert.equal(classifyAssistantDemoQueryTarget('Find this client'), 'clients');
  assert.equal(classifyAssistantDemoQueryTarget('Show my policy documents'), 'documents');
  assert.equal(classifyAssistantDemoQueryTarget('Busca adjuntos'), 'documents');
  assert.equal(classifyAssistantDemoQueryTarget('Show upcoming calendar events'), 'calendar');
  assert.equal(classifyAssistantDemoQueryTarget('Lista citas programadas'), 'calendar');
  assert.equal(classifyAssistantDemoQueryTarget('Show pending approvals'), 'approvals');
  assert.equal(classifyAssistantDemoQueryTarget('Ver aprobaciones pendientes'), 'approvals');
  assert.equal(classifyAssistantDemoQueryTarget('What should I work on next?'), 'summary');
});

test('assistant read filters are explicit, bounded, and use only supported local API statuses', () => {
  assert.deepEqual(classifyAssistantDemoQueryFilters('Show my open tasks', 'tasks'), { status:'open' });
  assert.deepEqual(classifyAssistantDemoQueryFilters('Busca tareas bloqueadas', 'tasks'), { status:'blocked' });
  assert.deepEqual(classifyAssistantDemoQueryFilters('List closed claims', 'claims'), { status:'closed' });
  assert.deepEqual(classifyAssistantDemoQueryFilters('Busca el claim “OCS-26-01482”', 'claims'), { q:'OCS-26-01482' });
  assert.deepEqual(classifyAssistantDemoQueryFilters('List clients and tell me about the process', 'clients'), {});
  assert.equal(classifyAssistantDemoQueryFilters(`tasks "${'x'.repeat(130)}"`, 'tasks').q.length, 100);
  assert.deepEqual(classifyAssistantDemoQueryFilters('Show pending approvals', 'approvals'), {status:'pending'});
  assert.deepEqual(classifyAssistantDemoQueryFilters('List cancelled events', 'calendar'), {status:'cancelled'});
});

test('assistant read summaries require the matching permission and expose only bounded display fields', () => {
  const denied = answerAssistantDemoReadQuery('list claims', { target:'claims', records:[{claimNumber:'SYN-1'}], capabilities:['tasks.read'] });
  assert.match(denied, /no tiene permiso/);
  const answer = answerAssistantDemoReadQuery('list claims', {
    target:'claims', capabilities:['claims.read'], language:'en',
    records:[{id:'secret-id',claimNumber:'SYN-2041',stage:'Inspection',lossType:'wind',clientName:'Fictional Person',email:'person@example.invalid'}],
  });
  assert.match(answer, /SYN-2041 · Inspection · wind/);
  assert.doesNotMatch(answer, /secret-id|Fictional Person|person@example/);
});

test('assistant task and client answers are local, synthetic, and safe for empty pages', () => {
  const taskAnswer = answerAssistantDemoReadQuery('tasks', {
    target:'tasks', capabilities:['tasks.read'], language:'es',
    records:[{id:'task-id',title:'Pedir fotos de techo',status:'open',priority:'high',dueAt:'2026-11-08T15:00:00Z',assigneeName:'Fictional Adjuster'},{id:'task-id-2',title:'Revisar estimado',status:'blocked',priority:'normal',assigneeName:'Hidden Adjuster'}],
  });
  assert.match(taskAnswer, /Tareas sintéticas visibles.*Pedir fotos de techo.*open.*high.*Revisar estimado.*blocked/);
  assert.doesNotMatch(taskAnswer, /task-id|Fictional Adjuster|Hidden Adjuster/);
  const bounded = answerAssistantDemoReadQuery('clients', { target:'clients', capabilities:['clients.read'], records:Array.from({length:10},(_,index)=>({displayName:`Synthetic ${index}`,status:'active'})) });
  assert.match(bounded, /Synthetic 4/);
  assert.doesNotMatch(bounded, /Synthetic 5/);
  assert.match(answerAssistantDemoReadQuery('clientes', { target:'clients', capabilities:['clients.read'], records:[{displayName:'Fictional Client',status:'active',email:'hidden@example.invalid'}] }), /Clientes sintéticos visibles/);
  assert.doesNotMatch(answerAssistantDemoReadQuery('clientes', { target:'clients', capabilities:['clients.read'], records:[{displayName:'Fictional Client',status:'active',email:'hidden@example.invalid'}] }), /hidden@example/);
  assert.match(answerAssistantDemoReadQuery('tasks', { target:'tasks', capabilities:['tasks.read'], records:[] }), /no contiene tareas/);
});

test('assistant document lookup requires documents.read and summarizes metadata without filenames or IDs', () => {
  const records=[
    {id:'private-document-id',documentType:'policy_source',status:'available_internal',classification:'internal',fileName:'policyholder-name-policy.pdf',byteSize:98231,claimReference:'OCS-26-01999'},
    {id:'private-document-id-2',documentType:'estimate',status:'quarantined',classification:'restricted',fileName:'estimate-private.pdf'},
  ];
  const denied=answerAssistantDemoReadQuery('show policy documents',{target:'documents',records,capabilities:['claims.read'],language:'en'});
  assert.match(denied,/cannot read these records/);
  const answer=answerAssistantDemoReadQuery('show policy documents',{target:'documents',records,capabilities:['documents.read'],language:'en'});
  assert.match(answer,/Synthetic documents visible.*policy_source · available_internal · internal.*estimate · quarantined · restricted/);
  assert.doesNotMatch(answer,/private-document-id|policyholder-name|estimate-private|98231|OCS-26-01999/);
  const spanish=answerAssistantDemoReadQuery('documentos',{target:'documents',records:[],capabilities:['documents.read'],language:'es'});
  assert.match(spanish,/no contiene documentos/);
});

test('assistant calendar lookup requires calendar.read and excludes event title, location, claim and actor details',()=>{
  const records=[{id:'event-private-id',eventType:'inspection',status:'scheduled',startsAt:'2026-11-08T15:30:00.000Z',endsAt:'2026-11-08T16:00:00.000Z',title:'Fictional Client inspection',location:'123 Private Street',claimId:'claim-secret',assigneeName:'Private Adjuster'}];
  const denied=answerAssistantDemoReadQuery('calendar events',{target:'calendar',records,capabilities:['tasks.read'],language:'en'});
  assert.match(denied,/cannot read these records/);
  const answer=answerAssistantDemoReadQuery('calendar events',{target:'calendar',records,capabilities:['calendar.read'],language:'en'});
  assert.match(answer,/Synthetic events visible.*2026-11-08T15:30 · inspection · scheduled/);
  assert.doesNotMatch(answer,/event-private-id|Fictional Client|Private Street|claim-secret|Private Adjuster|16:00/);
  assert.match(answerAssistantDemoReadQuery('agenda',{target:'calendar',records:[],capabilities:['calendar.read'],language:'es'}),/no contiene eventos/);
});

test('assistant approvals lookup requires approvals.read and exposes counts without proposal content',()=>{
  const records=[
    {id:'approval-private-id',actionType:'email_draft',status:'pending',title:'Private client update',summary:'Private summary',claimId:'claim-secret',createdBy:'actor-secret',preview:{recipient:'private@example.invalid'}},
    {id:'approval-private-id-2',actionType:'email_draft',status:'pending',title:'Other private update',summary:'Another private summary'},
    {id:'approval-private-id-3',actionType:'document_generation',status:'approved',title:'Private letter'},
  ];
  const denied=answerAssistantDemoReadQuery('pending approvals',{target:'approvals',records,capabilities:['approvals.write'],language:'en'});
  assert.match(denied,/cannot read these records/);
  const answer=answerAssistantDemoReadQuery('pending approvals',{target:'approvals',records,capabilities:['approvals.read'],language:'en'});
  assert.match(answer,/Synthetic approvals visible.*pending · email_draft: 2.*approved · document_generation: 1/);
  assert.doesNotMatch(answer,/approval-private-id|Private client|Private summary|claim-secret|actor-secret|private@example/);
});
