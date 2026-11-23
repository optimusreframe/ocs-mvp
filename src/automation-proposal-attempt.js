import {buildAutomationApprovalDraftRequest} from './automation-approval-client.js';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const HASH=/^[a-f0-9]{64}$/;
const STORAGE_KEY='ocs.automation-proposal-attempts.v1';
export const MAX_AUTOMATION_PROPOSAL_ATTEMPTS=20;
function canonical(value){if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;return JSON.stringify(value);}
export async function automationProposalRequestFingerprint(rule,init,cryptoApi=globalThis.crypto){
  const value={method:'POST',route:'/v1/agency/automation-rules/:ruleId/proposals',params:{ruleId:rule.id},ifMatch:init.headers['if-match']??null,body:JSON.parse(init.body)};
  const bytes=await cryptoApi.subtle.digest('SHA-256',new TextEncoder().encode(canonical(value)));
  return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function validRecord(item){return item&&typeof item==='object'&&!Array.isArray(item)&&UUID.test(item.ruleId??'')&&UUID.test(item.idempotencyKey??'')&&HASH.test(item.requestFingerprint??'')&&Number.isSafeInteger(item.ruleVersion)&&item.ruleVersion>0&&typeof item.actor==='string'&&item.actor.length>0&&item.actor.length<=200&&typeof item.context==='string'&&item.context.length>0&&item.context.length<=2000&&(item.owner===undefined||(typeof item.owner==='string'&&item.owner.length>0&&item.owner.length<=2000));}
function ownerOf(item){return item.owner??item.context;}
function recordOnly(item){const owner=ownerOf(item);return {actor:item.actor,owner,context:owner,ruleId:item.ruleId,ruleVersion:item.ruleVersion,idempotencyKey:item.idempotencyKey,requestFingerprint:item.requestFingerprint};}
function storedRecord(item){if(item.owner!==undefined)return recordOnly(item);return {actor:item.actor,context:item.context,ruleId:item.ruleId,ruleVersion:item.ruleVersion,idempotencyKey:item.idempotencyKey,requestFingerprint:item.requestFingerprint};}
function readStoredRecords(storage){
  const raw=storage.getItem(STORAGE_KEY);if(raw==null)return [];
  if(raw.length>60000)throw new Error('The local attempt references are invalid. Review before clearing them.');
  let parsed;try{parsed=JSON.parse(raw)}catch{throw new Error('The local attempt references are invalid. Review before clearing them.')}
  if(!Array.isArray(parsed)||parsed.length>MAX_AUTOMATION_PROPOSAL_ATTEMPTS||parsed.some(x=>!validRecord(x)))throw new Error('The local attempt references are invalid. Review before clearing them.');
  return parsed;
}
export function readAutomationProposalAttempts(storage,context,actor,owner=context){
  // Other principals remain private and recoverable; a permission refresh must
  // not destroy an uncertain command's key. Execution still uses current context.
  let records=readStoredRecords(storage);
  const legacy=x=>x.owner===undefined&&x.actor===actor&&x.context===context;
  if(records.some(legacy)){records=records.map(x=>legacy(x)?{...recordOnly(x),owner,context:owner}:storedRecord(x));storage.setItem(STORAGE_KEY,JSON.stringify(records));}
  const items=records.filter(x=>x.actor===actor&&ownerOf(x)===owner);
  return Object.fromEntries(items.map(x=>[x.requestFingerprint,{...recordOnly(x),context,busy:false,error:'',result:null}]));
}
export function saveAutomationProposalAttempts(storage,attempts,scope={}){
  const entries=Object.values(attempts),actor=scope.actor??entries[0]?.actor,owner=scope.owner??(entries[0]&&ownerOf(entries[0]));
  if(!actor||!owner||entries.some(x=>!validRecord(x)||x.actor!==actor||ownerOf(x)!==owner))throw new Error('A single scoped attempt owner is required.');
  const items=[...readStoredRecords(storage).filter(x=>x.actor!==actor||ownerOf(x)!==owner).map(storedRecord),...entries.map(recordOnly)];
  if(items.length>MAX_AUTOMATION_PROPOSAL_ATTEMPTS)throw new Error('Review the pending attempt references before creating another proposal.');
  storage.setItem(STORAGE_KEY,JSON.stringify(items));return true;
}
export async function prepareAutomationProposalAttempt({rule,proposal,event,actor,context,owner=context,existing={},makeId=()=>crypto.randomUUID(),cryptoApi}={}){
  if(!UUID.test(rule?.id??'')||!actor||!context)throw new TypeError('A scoped rule and actor are required.');
  // Fingerprint excludes the key, so a restored exact preview reuses its original key.
  const candidate=buildAutomationApprovalDraftRequest({rule,proposal,event,idempotencyKey:'fingerprint-placeholder'});
  const requestFingerprint=await automationProposalRequestFingerprint(rule,candidate.init,cryptoApi);
  const previous=existing[requestFingerprint];
  if(previous&&(previous.actor!==actor||previous.context!==context||previous.ruleId!==rule.id||previous.ruleVersion!==rule.version||ownerOf(previous)!==owner))throw new Error('The proposal attempt context changed.');
  const idempotencyKey=previous?.idempotencyKey||makeId();
  const request=buildAutomationApprovalDraftRequest({rule,proposal,event,idempotencyKey});
  const attempt={actor,context,owner,ruleId:rule.id,ruleVersion:rule.version,idempotencyKey,requestFingerprint,...request};
  if(!validRecord(attempt))throw new TypeError('A valid stable proposal attempt is required.');
  return Object.freeze(attempt);
}
export async function resolveAutomationProposalAttempt({attempt,request,isCurrent=()=>true}){
  if(!validRecord(attempt))throw new TypeError('The attempt reference is invalid.');
  if(!isCurrent())return {kind:'stale'};
  const result=await request(`/v1/agency/automation-rules/${encodeURIComponent(attempt.ruleId)}/proposals/resolve`,{method:'POST',headers:{'content-type':'application/json','idempotency-key':attempt.idempotencyKey},body:JSON.stringify({requestFingerprint:attempt.requestFingerprint})},attempt.actor);
  if(!isCurrent())return {kind:'stale'};
  if(result.body?.state==='unknown'&&result.body.approval===null)return {kind:'unknown'};
  const item=result.body?.approval;
  if(result.body?.state!=='found'||!UUID.test(item?.id??'')||item.preview?.automationRuleId!==attempt.ruleId||item.preview?.automationRuleVersion!==attempt.ruleVersion)throw new Error('The authorized proposal result could not be verified.');
  return {kind:'found',item};
}
export async function executeAutomationProposalAttempt({attempt,request,isCurrent=()=>true,resolveOnly=false}){
  let mutationStarted=false;
  try{
    const known=await resolveAutomationProposalAttempt({attempt,request,isCurrent});
    if(known.kind!=='unknown'||resolveOnly||!attempt.init)return known;
    if(!isCurrent())return {kind:'stale'};
    mutationStarted=true;
    const result=await request(attempt.url,attempt.init,attempt.actor);
    if(!isCurrent())return {kind:'stale',mayHaveCommitted:true};
    const item=result.body;
    if(!UUID.test(item?.id??'')||item.preview?.automationRuleId!==attempt.ruleId||item.preview?.automationRuleVersion!==attempt.ruleVersion)throw new Error('The proposal result could not be verified.');
    return {kind:'found',item};
  }catch(error){
    if(!isCurrent())return {kind:'stale',mayHaveCommitted:mutationStarted};
    if(mutationStarted){try{const known=await resolveAutomationProposalAttempt({attempt,request,isCurrent});if(known.kind==='found')return known;if(known.kind==='stale')return {...known,mayHaveCommitted:true};}catch(readError){return {kind:'uncertain',status:readError.status||error.status||0};}}
    return {kind:'uncertain',status:error.status||0};
  }
}
export function renderAutomationProposalAttemptPanel({root,el,attempts,onResolve,onRetry,onOpen,onForget,onRender,english=false}){
  const entries=Object.values(attempts);if(!entries.length)return;
  const t=(es,en)=>english?en:es,panel=el('section',{class:'card mt','aria-label':t('Resultados de propuestas','Proposal attempt results')});panel.append(el('h2',{class:'cardtitle'},t('Resultados de propuestas','Proposal attempt results')),el('p',{class:'smalltxt'},t('Unknown no significa que no se creó. Consulta el resultado antes de iniciar otra operación. Las referencias locales no cancelan propuestas.','Unknown does not mean nothing was created. Check the result before starting another operation. Local references do not cancel proposals.')));
  for(const entry of entries){const row=el('article',{class:'module-note'});row.append(el('p',{},`${t('Regla','Rule')} ${entry.ruleId} · v${entry.ruleVersion}`));
    if(entry.error)row.append(el('p',{role:'alert'},entry.error));
    const control=(label,fn)=>{const b=el('button',{type:'button',class:'btn sm',disabled:entry.busy},label);b.addEventListener('click',fn);row.append(b)};
    if(entry.busy)row.append(el('p',{role:'status'},t('Verificando resultado…','Checking result…')));
    else if(entry.result){if(entry.result.taskSource?.state==='outdated')row.append(el('p',{role:'status'},t('La fuente cambió. Revisión y aplicación bloqueadas; consulta el estado actual en Aprobaciones.','The source changed. Review and application are blocked; check the current state in Approvals.')));row.append(el('p',{role:'status'},t(`Propuesta disponible · estado ${entry.result.status}. Consulta el estado actual en Aprobaciones.`,`Proposal available · status ${entry.result.status}. Check its current state in Approvals.`)));control(t('Abrir en Aprobaciones','Open in Approvals'),()=>onOpen(entry));control(t('Ocultar referencia confirmada','Hide confirmed reference'),()=>onForget(entry));}
    else{row.append(el('p',{role:'status'},t('Resultado no confirmado. La consulta no crea ni ejecuta una propuesta.','Result not confirmed. Lookup does not create or execute a proposal.')));control(t('Consultar resultado','Check result'),()=>onResolve(entry));if(entry.init)control(t('Reintentar el mismo intento','Retry same attempt'),()=>onRetry(entry));}
    if(!entry.busy&&!entry.result){if(entry.confirmForget){row.append(el('p',{role:'status'},t('Olvidar solo elimina esta referencia local. No cancela la propuesta ni confirma ausencia de efecto. Revisa Aprobaciones antes de otro intento.','Forgetting removes only this local reference. It neither cancels the proposal nor proves no effect. Review Approvals before another attempt.')));control(t('Confirmar olvido local','Confirm local removal'),()=>onForget(entry));}else control(t('Olvidar solo referencia local','Forget local reference only'),()=>{entry.confirmForget=true;onRender()})}
    panel.append(row);
  }root.append(panel);
}
