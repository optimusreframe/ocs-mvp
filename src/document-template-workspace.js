import {createTemplateSourceWorkspace,readTemplateSourceResponse} from './template-source-workspace.js';
import{templateRenderReferenceInput,projectTemplateRenderReference,prepareSourceClaimReview,projectSourceClaimReview,prepareSourceClaimCommand}from'./claim-source-template-command.js';
import{claimTemplateArtifactReference,prepareClaimTemplateArtifactCommand,projectClaimTemplateArtifactIntent,claimTemplateArtifactLifecycle,projectReviewedClaimTemplateArtifact}from'./claim-template-artifact-command.js';
import{templateWriteReference,prepareTemplateWriteCommand,projectTemplateWriteIntent}from'./document-template-write-command.js';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TEMPLATE_KEY = /^[a-z][a-z0-9_-]{0,39}$/;
const PLACEHOLDERS = new Set(['agency.name', 'client.name', 'claim.number', 'claim.lossDate', 'claim.lossType', 'claim.region']);
const MAPPED_SOURCES = new Set(PLACEHOLDERS);
const validText = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;

function validateMappings(mappings, resolved = false) {
  if (!Array.isArray(mappings) || mappings.length > 100) throw new Error('El mapeo de campos no pasó la validación del cliente.');
  const seen = new Set();
  return Object.freeze(mappings.map((mapping) => {
    if (!mapping || !validText(mapping.pdfField, 120) || !MAPPED_SOURCES.has(mapping.sourceField)
      || (resolved && typeof mapping.value !== 'string')) throw new Error('El mapeo de campos no pasó la validación del cliente.');
    const key = mapping.pdfField.trim().toLocaleLowerCase('en-US');
    if (seen.has(key)) throw new Error('El mapeo contiene nombres de campo duplicados.');
    seen.add(key);
    return Object.freeze({ pdfField: mapping.pdfField, sourceField: mapping.sourceField, ...(resolved ? { value: mapping.value } : {}) });
  }));
}

export function documentTemplateRequestIsCurrent({ requestToken, currentRequestToken, actor, currentActor, context, currentContext, canManage }) {
  return Number.isSafeInteger(requestToken) && requestToken > 0 && requestToken === currentRequestToken
    && typeof actor === 'string' && actor.length > 0 && actor === currentActor
    && typeof context === 'string' && context.length > 0 && context === currentContext && canManage === true;
}

function validateDraft(item) {
  if (!item || !UUID.test(item.id || '') || !validText(item.name, 120) || !TEMPLATE_KEY.test(item.documentType || '')
    || !['text-v1','acroform-text-v1'].includes(item.renderMode)
    || !validText(item.content, 20000) || !['draft', 'archived'].includes(item.status)
    || !Array.isArray(item.fieldMappings)
    || !Number.isSafeInteger(item.version) || item.version < 1 || !UUID.test(item.createdBy || '') || !UUID.test(item.updatedBy || '')
    || !validText(item.createdAt, 40) || !validText(item.updatedAt, 40)) throw new Error('El template no pasó la validación del cliente.');
  return Object.freeze({ id: item.id, renderMode:item.renderMode, name: item.name, documentType: item.documentType, content: item.content, fieldMappings: validateMappings(item.fieldMappings), status: item.status, version: item.version, createdBy: item.createdBy, updatedBy: item.updatedBy, createdAt: item.createdAt, updatedAt: item.updatedAt });
}

function validatePreview(item, draftId, version) {
  if (!item || item.draftId !== draftId || item.version !== version || !TEMPLATE_KEY.test(item.documentType || '')
    || typeof item.content !== 'string' || item.content.length > 20000 || !Array.isArray(item.missingValues) || !Array.isArray(item.fieldMappings)
    || !item.missingValues.every((value) => PLACEHOLDERS.has(value)) || item.previewOnly !== true || item.generated !== false
    || !Array.isArray(item.externalEffects) || item.externalEffects.length !== 0) throw new Error('La vista previa del template no pasó la validación segura.');
  return Object.freeze({ draftId, version, documentType: item.documentType, content: item.content, missingValues: Object.freeze([...item.missingValues]), fieldMappings: validateMappings(item.fieldMappings, true), previewOnly: true, generated: false, externalEffects: Object.freeze([]) });
}

async function request(fetchImpl, agencyId, path, { method = 'GET', version, idempotencyKey, body, binary=false, decode, errorMessages } = {}) {
  const headers = { accept: 'application/json', 'x-ocs-agency-id': agencyId };
  if (body !== undefined) headers['content-type'] = binary ? 'application/octet-stream' : 'application/json';
  if (version !== undefined) headers['if-match'] = `"${version}"`;
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const response = await fetchImpl(path, { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers, ...(body === undefined ? {} : { body: binary ? body : JSON.stringify(body) }) });
  const messages = { 401: 'La sesión expiró. Vuelve a iniciar sesión.', 403: 'Tu rol no puede administrar templates documentales en esta agencia.', 404: 'El template no existe o está fuera del alcance de esta agencia.', 409: 'El template está archivado y no puede modificarse ni previsualizarse.', 412: 'El template cambió. Actualiza la lista y vuelve a intentarlo.' };
  if (!response.ok) throw Object.assign(new Error((errorMessages?.[response.status]??messages[response.status]) || `No se pudo completar la operación del template (HTTP ${response.status}).`), { status: response.status });
  return { body: decode ? await decode(response) : await response.json(), response };
}

export function createDocumentTemplateWorkspace({ agencyId, fetchImpl = globalThis.fetch } = {}) {
  if (!UUID.test(agencyId || '') || typeof fetchImpl !== 'function') throw new TypeError('A verified agency and fetch implementation are required.');
  async function intent(input,cancel=false){const ref=templateWriteReference(input),params=new URLSearchParams({kind:ref.kind});if(ref.kind==='update'){params.set('targetId',ref.targetId);params.set('version',String(ref.version))}
    const {body}=await request(fetchImpl,agencyId,'/v1/agency/document-template-draft-write-intent'+(cancel?'/cancel':'?'+params),{method:cancel?'POST':'GET',idempotencyKey:ref.key,...(cancel?{body:{kind:ref.kind,targetId:ref.targetId,version:ref.version}}:{})});return projectTemplateWriteIntent(body,ref,{cancel});
  }
  async function artifactIntent(input,cancel=false){const ref=claimTemplateArtifactReference(input),params=new URLSearchParams({templateVersion:String(ref.templateVersion)});if(ref.claimVersion!==null)params.set('claimVersion',String(ref.claimVersion));
    const {body}=await request(fetchImpl,agencyId,`/v1/claims/${ref.claimId}/document-template-artifact-intents/${ref.draftId}`+(cancel?'/cancel':'?'+params),{method:cancel?'POST':'GET',idempotencyKey:ref.key,...(cancel?{body:{templateVersion:ref.templateVersion,claimVersion:ref.claimVersion}}:{})});return projectClaimTemplateArtifactIntent(body,ref,{cancel});
  }
  const workspace=Object.freeze({
    ...createTemplateSourceWorkspace({agencyId,request:(path,options)=>request(fetchImpl,agencyId,path,{...options,decode:readTemplateSourceResponse,errorMessages:{409:'El intento requiere consultar su resultado antes de volver a enviar.',413:'La fuente excede el límite permitido.',422:'El mapeo no coincide con la fuente revisada.',503:'El resultado no está confirmado; conserva el intento y consulta su resultado.'}})}),
    async renderReference(input){const r=templateRenderReferenceInput(input),{body}=await request(fetchImpl,agencyId,`/v1/agency/document-template-drafts/${r.draftId}/render-reference?templateVersion=${r.templateVersion}`);return projectTemplateRenderReference(body,r)},
    async reviewSourceClaimDocument(input){const r=prepareSourceClaimReview(input),{body}=await request(fetchImpl,agencyId,`/v1/claims/${r.claimId}/document-template-artifacts/${r.draftId}/source-review`,{method:'POST',version:r.templateVersion,body:{claimVersion:r.claimVersion,sourceBindingId:r.sourceBindingId,sourceBindingSha256:r.sourceBindingSha256}});return projectSourceClaimReview(body,r)},
    async generateReviewedSourceClaimDocument(input){const c=prepareSourceClaimCommand(input),{body,response}=await request(fetchImpl,agencyId,`/v1/claims/${c.claimId}/document-template-artifacts/${c.draftId}`,{method:'POST',version:c.templateVersion,idempotencyKey:c.key,body:{claimVersion:c.claimVersion,sourceBindingId:c.sourceBindingId,sourceBindingSha256:c.sourceBindingSha256,sourceReviewSha256:c.sourceReviewSha256}});if(response.headers?.get?.('x-ocs-artifact-mode')!=='synthetic-private-quarantine')throw Error('Invalid source artifact mode.');return projectReviewedClaimTemplateArtifact(body,prepareClaimTemplateArtifactCommand(Object.fromEntries(['claimId','draftId','templateVersion','claimVersion','key'].map(k=>[k,c[k]]))))},

    async generateReviewedClaimDocument(input){const command=prepareClaimTemplateArtifactCommand(input);return projectReviewedClaimTemplateArtifact(await workspace.generateClaimDocument({claimId:command.claimId,draftId:command.draftId,version:command.templateVersion,claimVersion:command.claimVersion,idempotencyKey:command.key}),command)},
    claimArtifactIntent:input=>artifactIntent(input),cancelClaimArtifactIntent:input=>artifactIntent(input,true),
    async writeDraft(input){const command=prepareTemplateWriteCommand(input),record=await(command.kind==='create'?workspace.create(command.fields,command.key):workspace.update(command.targetId,command.version,command.fields,command.key));if(command.kind==='update'&&record.version<command.version)throw Error('Invalid template write version.');return record},
    writeIntent:input=>intent(input),cancelWriteIntent:input=>intent(input,true),
    async list({ status = '', q = '', cursor = null, limit = 50 } = {}) {
      if (!['', 'draft', 'archived'].includes(status) || typeof q !== 'string' || q.length > 100 || !(cursor === null || validText(cursor, 500)) || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Template filters are invalid.');
      const query = new URLSearchParams({ limit: String(limit) }); if (status) query.set('status', status); if (q.trim()) query.set('q', q.trim()); if (cursor) query.set('cursor', cursor);
      const { body } = await request(fetchImpl, agencyId, `/v1/agency/document-template-drafts?${query}`);
      if (!body || !Array.isArray(body.items) || body.items.length > limit || !(body.nextCursor === null || validText(body.nextCursor, 500))) throw new Error('La lista de templates no pasó la validación del cliente.');
      return Object.freeze({ items: Object.freeze(body.items.map(validateDraft)), nextCursor: body.nextCursor });
    },
    async create(fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (fields && Object.hasOwn(fields, 'fieldMappings')) validateMappings(fields.fieldMappings);
      if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).some((key) => !['name', 'documentType', 'content', 'fieldMappings'].includes(key))
        || !validText(fields.name?.trim(), 120) || !TEMPLATE_KEY.test(fields.documentType || '') || !validText(fields.content, 20000)
        || (Object.hasOwn(fields, 'fieldMappings') && !Array.isArray(fields.fieldMappings))
        || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('Template fields and idempotency key are invalid.');
      const { body, response } = await request(fetchImpl, agencyId, '/v1/agency/document-template-drafts', { method: 'POST', idempotencyKey, body: fields });
      const draft = validateDraft(body); if (response.headers?.get?.('etag') !== `"${draft.version}"`) throw new Error('El template creado no devolvió una versión vigente.'); return draft;
    },
    async read(draftId) {
      if (!UUID.test(draftId || '')) throw new TypeError('A valid template ID is required.');
      const { body, response } = await request(fetchImpl, agencyId, `/v1/agency/document-template-drafts/${encodeURIComponent(draftId)}`);
      const draft = validateDraft(body); if (draft.id !== draftId || response.headers?.get?.('etag') !== `"${draft.version}"`) throw new Error('El template no pasó la validación de versión.'); return draft;
    },
    async update(draftId, version, fields, idempotencyKey = globalThis.crypto?.randomUUID?.()) {
      if (fields && Object.hasOwn(fields, 'fieldMappings')) validateMappings(fields.fieldMappings);
      if (!UUID.test(draftId || '') || !Number.isSafeInteger(version) || version < 1 || !fields || typeof fields !== 'object' || Array.isArray(fields)
        || !Object.keys(fields).length || Object.keys(fields).some((key) => !['name', 'documentType', 'content', 'status', 'fieldMappings'].includes(key))
        || (Object.hasOwn(fields, 'name') && !validText(fields.name.trim(), 120)) || (Object.hasOwn(fields, 'documentType') && !TEMPLATE_KEY.test(fields.documentType))
        || (Object.hasOwn(fields, 'content') && !validText(fields.content, 20000)) || (Object.hasOwn(fields, 'status') && !['draft', 'archived'].includes(fields.status))
        || (Object.hasOwn(fields, 'fieldMappings') && !Array.isArray(fields.fieldMappings))
        || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 200) throw new TypeError('Template update is invalid.');
      const { body, response } = await request(fetchImpl, agencyId, `/v1/agency/document-template-drafts/${encodeURIComponent(draftId)}`, { method: 'PATCH', version, idempotencyKey, body: fields });
      const draft = validateDraft(body); if (draft.id !== draftId || response.headers?.get?.('etag') !== `"${draft.version}"`) throw new Error('El template actualizado no pasó la validación de versión.'); return draft;
    },
    async preview(draftId, version) {
      if (!UUID.test(draftId || '') || !Number.isSafeInteger(version) || version < 1) throw new TypeError('A valid template ID and version are required.');
      const { body } = await request(fetchImpl, agencyId, `/v1/agency/document-template-drafts/${encodeURIComponent(draftId)}/preview`, { method: 'POST', version, body: {} });
      return validatePreview(body, draftId, version);
    },
    async generateDemoPdf(draftId, version) {
      if (!UUID.test(draftId || '') || !Number.isSafeInteger(version) || version < 1) throw new TypeError('A valid template ID and version are required.');
      const response = await fetchImpl(`/v1/agency/document-template-drafts/${encodeURIComponent(draftId)}/generate-demo-pdf`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { accept: 'application/pdf', 'content-type': 'application/json', 'x-ocs-agency-id': agencyId, 'if-match': `"${version}"` }, body: '{}' });
      if (!response.ok) {
        const messages = { 401: 'La sesión expiró. Vuelve a iniciar sesión.', 403: 'Tu rol no puede generar artefactos de templates en esta agencia.', 404: 'El template no existe o está fuera del alcance de esta agencia.', 409: 'Solo los borradores activos pueden generar el PDF demo.', 412: 'El template cambió. Actualiza la lista y vuelve a intentarlo.' };
        throw Object.assign(new Error(messages[response.status] || `No se pudo generar el artefacto (HTTP ${response.status}).`), { status: response.status });
      }
      const contentType = response.headers?.get?.('content-type')?.split(';')[0]?.trim();
      const filename = /^attachment;\s*filename="(ocs-demo-[a-z0-9_-]{1,40}\.pdf)"$/i.exec(response.headers?.get?.('content-disposition') || '')?.[1];
      if (contentType !== 'application/pdf' || response.headers?.get?.('x-ocs-artifact-mode') !== 'synthetic-demo' || !filename || typeof response.blob !== 'function') throw new Error('El PDF no pasó la validación segura de artefacto sintético.');
      const sourceId=response.headers.get('x-ocs-template-id'),sourceVersion=response.headers.get('x-ocs-template-version'),hash=response.headers.get('x-ocs-artifact-sha256'),length=response.headers.get('x-ocs-artifact-bytes');
      if(sourceId!==draftId||sourceVersion!==String(version)||typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash)||typeof length!=='string'||!/^[1-9][0-9]*$/.test(length)||!Number.isSafeInteger(Number(length))||Number(length)>52428800||response.headers.get('x-content-type-options')!=='nosniff'||!/(?:^|,)\s*private\s*(?:,|$)/i.test(response.headers.get('cache-control')??'')||!/(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.headers.get('cache-control')??''))throw new Error('El PDF no pasó la validación segura de procedencia.');
      const blob = await response.blob(); if (!blob||typeof blob.size!=='number'||blob.size!==Number(length)||blob.size<16||blob.size>52428800||typeof blob.arrayBuffer!=='function'||blob.type&&blob.type!=='application/pdf') throw new Error('El contenido del artefacto no coincide con su tipo PDF.');
      const bytes=new Uint8Array(await blob.arrayBuffer());if(bytes.byteLength!==blob.size||new TextDecoder().decode(bytes.subarray(0,9))!=='%PDF-1.4\n'||!new TextDecoder().decode(bytes.subarray(-64)).trimEnd().endsWith('%%EOF'))throw new Error('El PDF no pasó la validación de contenido.');
      const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes),actual=[...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');if(actual!==hash)throw new Error('El PDF no pasó la validación de integridad.');
      return Object.freeze({ blob, filename, draftId:sourceId,version,sha256:hash,byteSize:blob.size });
    },
    async generateClaimDocument({ claimId, draftId, version, claimVersion, idempotencyKey = globalThis.crypto?.randomUUID?.() } = {}) {
      if (!UUID.test(claimId || '') || !UUID.test(draftId || '') || !Number.isSafeInteger(version) || version < 1
        || version > 2147483647 || (claimVersion !== undefined && (!Number.isSafeInteger(claimVersion) || claimVersion < 1 || claimVersion > 2147483647))
        || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 128) throw new TypeError('Claim, template version, and idempotency key are required.');
      const { body, response } = await request(fetchImpl, agencyId, `/v1/claims/${encodeURIComponent(claimId)}/document-template-artifacts/${encodeURIComponent(draftId)}`, { method: 'POST', version, idempotencyKey, body: claimVersion === undefined ? {} : { claimVersion } });
      const source = body?.templateSource;
      if (!body || !UUID.test(body.id || '') || body.claimId !== claimId || body.documentType !== 'generated_template'
        || !claimTemplateArtifactLifecycle(body.status,body.scanStatus) || body.classification !== 'internal' || body.visibility !== 'internal'
        || ['content','storageKey','downloadUrl'].some(key=>Object.hasOwn(body,key))
        || !source || source.draftId !== draftId || source.version !== version || !validText(source.name, 120)
        || !Number.isSafeInteger(source.claimVersion) || source.claimVersion < 1 || (claimVersion !== undefined && source.claimVersion !== claimVersion)
        || response.headers?.get?.('x-ocs-artifact-mode') !== 'synthetic-private-quarantine') throw new Error('El documento no pasó la validación de cuarentena privada.');
      return Object.freeze({...body,templateSource:Object.freeze({...source})});
    },
  });
  return workspace;
}
