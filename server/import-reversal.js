const row = (rows) => rows[0] ?? null;

const IMPORT_REVERSAL_HOLD_CLASS_LABELS=Object.freeze({
  claim_record:'claim',
  claim_relationship_record:'claim relationship',
  client_record:'client',
  policyholder_record:'policyholder',
  property_record:'property',
});

export function importReversalRetentionClasses(items){
  const classes=new Set(['claim_record','claim_relationship_record']);
  for(const item of items??[]){
    if(item.clientCreated)classes.add('client_record');
    if(item.propertyCreated)classes.add('property_record');
    if(item.createdPolicyholderIds?.length)classes.add('policyholder_record');
  }
  return [...classes].sort();
}

export async function readImportReversalHolds(db,agencyId,items){
  const classes=importReversalRetentionClasses(items);
  if(!classes.length)return [];
  const holds=(await db.query(`SELECT data_class AS "dataClass" FROM agency_retention_holds
    WHERE agency_id=$1 AND data_class=ANY($2::text[]) AND status='active' ORDER BY data_class`,[agencyId,classes])).rows;
  return holds.map(({dataClass})=>dataClass);
}

export async function lockImportReversalRetentionHolds(db,agencyId,items){
  const classes=importReversalRetentionClasses(items);
  for(const dataClass of classes)await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${agencyId}:${dataClass}`]);
  return {classes,activeClasses:await readImportReversalHolds(db,agencyId,items)};
}

export function addImportReversalHoldBlockers(check,activeClasses){
  if(!check||!activeClasses?.length)return check;
  const held=new Set(activeClasses);
  const items=check.items.map(item=>{
    const applicable=importReversalRetentionClasses([item]).filter(dataClass=>held.has(dataClass));
    if(!applicable.length)return item;
    const blockers=[...item.blockers,...applicable.map(dataClass=>`Un hold activo de clase completa para ${IMPORT_REVERSAL_HOLD_CLASS_LABELS[dataClass]} bloquea la reversión.`)];
    return {...item,eligible:false,blockers};
  });
  const blockers=[...check.blockers,...items.flatMap(item=>item.blockers.filter(message=>message.includes('hold activo')).map(message=>`${item.sourceRecordId}: ${message}`))];
  return {...check,canReverse:false,items,blockers};
}

// Keep every child table that can reference an import-created core row
// explicitly classified. The API contract test compares this list to the
// migrated PostgreSQL catalog so a future FK cannot silently bypass review.
export const IMPORT_REVERSAL_FOREIGN_KEY_HANDLING = Object.freeze({
  agency_support_tickets: 'blocks',
  agency_integration_inbox_events: 'blocks-while-linked-or-candidate-referenced',
  approval_requests: 'blocks-including-typed-direct-client-provenance',
  agency_automation_scheduled_actions: 'blocks-including-terminal-source-history',
  signature_packets: 'blocks',
  calendar_events: 'blocks',
  claim_document_extraction_drafts: 'blocks-until-extraction-lineage-is-resolved',
  client_contact_verification_challenges: 'blocks-until-verification-retention-is-resolved',
  claim_mitigation_partners: 'blocks',
  claim_notes: 'blocks',
  claim_policyholders: 'removed-with-imported-claim',
  claims: 'imported-target-or-dependent-claim-check',
  documents: 'blocks',
  email_claim_matches: 'retained-with-claim-link-cleared',
  finance_reconciliation_annotations: 'retained-as-tenant-local-reconciliation-history',
  policies: 'blocks',
  phone_claim_matches: 'blocks',
  policy_extraction_drafts: 'blocks',
  policy_extraction_jobs: 'blocks-until-job-resolved',
  portal_delivery_outbox: 'blocks-until-delivery-retention-is-resolved',
  policyholder_portal_stepup_challenges: 'cascade-with-imported-policyholder',
  policyholder_portal_identities: 'blocks',
  policyholders: 'guarded-created-policyholder-checks',
  properties: 'imported-target-or-dependent-property-check',
  property_mortgages: 'guarded-import-created-mortgage',
  support_access_grants: 'blocks-until-grant-history-is-resolved',
  tasks: 'blocks',
});

export async function evaluateImportReversal(db, agencyId, batch) {
  const records = (await db.query(`
    SELECT isr.source_record_id AS "sourceRecordId",isr.client_created AS "clientCreated",
      isr.property_created AS "propertyCreated",isr.created_policyholder_ids AS "createdPolicyholderIds",
      isr.created_mortgage_id AS "createdMortgageId",isr.created_mortgage_version_at_import AS "createdMortgageVersionAtImport",
      isr.client_version_at_import AS "clientVersionAtImport",isr.property_version_at_import AS "propertyVersionAtImport",
      isr.claim_version_at_import AS "claimVersionAtImport",c.id AS "claimId",c.version AS "claimVersion",c.status AS "claimStatus",
      p.id AS "propertyId",p.version AS "propertyVersion",p.status AS "propertyStatus",
      cl.id AS "clientId",cl.version AS "clientVersion",cl.status AS "clientStatus",
      (SELECT count(*) FROM tasks t WHERE t.agency_id=isr.agency_id AND (t.claim_id=c.id OR (isr.client_created AND t.client_id=cl.id))) AS "taskCount",
      (SELECT count(*) FROM documents d WHERE d.agency_id=isr.agency_id AND (d.claim_id=c.id OR d.policyholder_id=ANY(isr.created_policyholder_ids))) AS "documentCount",
      (SELECT count(*) FROM claim_notes n WHERE n.agency_id=isr.agency_id AND n.claim_id=c.id) AS "noteCount",
      (SELECT count(*) FROM calendar_events e WHERE e.agency_id=isr.agency_id AND e.claim_id=c.id) AS "eventCount",
      (SELECT count(*) FROM approval_requests a WHERE a.agency_id=isr.agency_id AND ((a.claim_id=c.id AND a.status<>'cancelled') OR (isr.client_created AND a.client_id=cl.id))) AS "approvalCount",
      (SELECT count(*) FROM approval_requests a WHERE a.agency_id=isr.agency_id AND a.claim_id=c.id AND a.status='cancelled') AS "cancelledApprovalCount",
      (SELECT count(*) FROM agency_automation_scheduled_actions schedule WHERE schedule.agency_id=isr.agency_id AND isr.client_created AND schedule.client_id=cl.id) AS "scheduledTaskCount",
      (SELECT count(*) FROM phone_claim_matches pm WHERE pm.agency_id=isr.agency_id AND pm.claim_id=c.id) AS "phoneMatchCount",
      (SELECT count(*) FROM claim_mitigation_partners m WHERE m.agency_id=isr.agency_id AND m.claim_id=c.id) AS "mitigationShareCount",
      (SELECT count(*) FROM mitigation_requests m WHERE m.agency_id=isr.agency_id AND m.claim_id=c.id) AS "mitigationRequestCount",
      (SELECT count(*) FROM portal_requests pr WHERE pr.agency_id=isr.agency_id AND pr.claim_id=c.id) AS "portalRequestCount",
      (SELECT count(*) FROM agency_integration_inbox_events inbox WHERE inbox.agency_id=isr.agency_id AND (inbox.claim_id=c.id OR c.id=ANY(inbox.candidate_claim_ids))) AS "integrationInboxEventCount",
      (SELECT count(*) FROM claims other WHERE other.agency_id=isr.agency_id AND other.client_id=cl.id AND NOT EXISTS(SELECT 1 FROM import_source_records batch_rows WHERE batch_rows.agency_id=isr.agency_id AND batch_rows.batch_id=isr.batch_id AND batch_rows.claim_id=other.id)) AS "otherClaimCount",
      (SELECT count(*) FROM properties other WHERE other.agency_id=isr.agency_id AND other.client_id=cl.id AND other.id<>p.id) AS "otherPropertyCount",
      (SELECT count(*) FROM claims other WHERE other.agency_id=isr.agency_id AND other.property_id=p.id AND other.id<>c.id) AS "otherPropertyClaimCount",
      (SELECT count(*) FROM policies pol WHERE pol.agency_id=isr.agency_id AND pol.property_id=p.id) AS "propertyPolicyCount",
      (SELECT count(*) FROM documents d WHERE d.agency_id=isr.agency_id AND d.property_id=p.id) AS "propertyDocumentCount",
      (SELECT count(*) FROM policies pol WHERE pol.agency_id=isr.agency_id AND pol.client_id=cl.id) AS "policyCount",
      (SELECT count(*) FROM policyholders ph WHERE ph.agency_id=isr.agency_id AND ph.client_id=cl.id AND NOT(ph.id=ANY(isr.created_policyholder_ids))) AS "extraPolicyholderCount",
      (SELECT count(*) FROM documents d WHERE d.agency_id=isr.agency_id AND d.client_id=cl.id) AS "clientDocumentCount",
      (SELECT count(*) FROM policy_extraction_drafts x WHERE x.agency_id=isr.agency_id AND x.client_id=cl.id) AS "extractionDraftCount",
      (SELECT count(*) FROM policy_extraction_jobs x WHERE x.agency_id=isr.agency_id AND x.client_id=cl.id) AS "extractionJobCount",
      (SELECT count(*) FROM claim_document_extraction_drafts x WHERE x.agency_id=isr.agency_id AND x.claim_id=c.id) AS "claimDocumentExtractionDraftCount",
      (SELECT count(*) FROM support_access_grants sag WHERE sag.agency_id=isr.agency_id AND sag.claim_id=c.id) AS "supportAccessGrantCount",
      (SELECT count(*) FROM property_mortgages m WHERE m.agency_id=isr.agency_id AND m.property_id=p.id) AS "mortgageCount",
      imported_mortgage.version AS "createdMortgageVersion",imported_mortgage.status AS "createdMortgageStatus",
      (SELECT count(*) FROM claim_policyholders cp WHERE cp.agency_id=isr.agency_id AND cp.policyholder_id=ANY(isr.created_policyholder_ids) AND cp.claim_id<>c.id) AS "otherHolderClaimCount",
      (SELECT count(*) FROM policyholder_portal_identities pb WHERE pb.agency_id=isr.agency_id AND pb.policyholder_id=ANY(isr.created_policyholder_ids)) AS "holderBindingCount"
    FROM import_source_records isr
    LEFT JOIN claims c ON c.agency_id=isr.agency_id AND c.id=isr.claim_id
    LEFT JOIN properties p ON p.agency_id=c.agency_id AND p.id=c.property_id
    LEFT JOIN property_mortgages imported_mortgage ON imported_mortgage.agency_id=isr.agency_id AND imported_mortgage.id=isr.created_mortgage_id AND imported_mortgage.property_id=p.id
    LEFT JOIN clients cl ON cl.agency_id=isr.agency_id AND cl.id=isr.client_id
    WHERE isr.agency_id=$1 AND isr.batch_id=$2 ORDER BY isr.source_record_id`, [agencyId, batch.id])).rows;
  const labels = {
    taskCount:'tarea(s)',documentCount:'documento(s)',noteCount:'nota(s)',eventCount:'evento(s) de calendario',
    approvalCount:'aprobación(es)',scheduledTaskCount:'intención(es) o historial de automatización de tareas',phoneMatchCount:'asociación(es) telefónica(s)',mitigationShareCount:'asociación(es) de mitigación',mitigationRequestCount:'solicitud(es) de mitigación',
    portalRequestCount:'solicitud(es) del portal',integrationInboxEventCount:'evento(s) de integración asociado(s) o candidato(s)',otherClaimCount:'claim(s) adicionales del cliente',otherPropertyCount:'propiedad(es) adicional(es) del cliente',
    otherPropertyClaimCount:'claim(s) asociado(s) a la propiedad',propertyPolicyCount:'póliza(s) asociada(s) a la propiedad',propertyDocumentCount:'documento(s) asociado(s) a la propiedad',
    policyCount:'póliza(s) del cliente',extraPolicyholderCount:'policyholder(s) adicionales del cliente',clientDocumentCount:'documento(s) del cliente',extractionDraftCount:'borrador(es) de extracción',extractionJobCount:'job(s) de extracción',claimDocumentExtractionDraftCount:'borrador(es) de extracción documental del claim',
    mortgageCount:'hipoteca(s)',otherHolderClaimCount:'claim(s) con policyholders compartidos',holderBindingCount:'vínculo(s) de acceso de policyholder',
    supportAccessGrantCount:'registro(s) de acceso temporal de soporte',
  };
  const clientOnly = new Set(['otherClaimCount','otherPropertyCount','policyCount','extraPolicyholderCount','clientDocumentCount','extractionDraftCount','extractionJobCount']);
  const items = records.map(record => {
    const blockers=[];
    if (!record.claimId) blockers.push('El claim importado ya no existe.');
    else if (record.claimVersion!==record.claimVersionAtImport) blockers.push('El claim cambió desde la importación.');
    if (record.claimStatus!=='open') blockers.push('El claim ya no está abierto.');
    if (!record.propertyId||record.propertyStatus!=='active') blockers.push('La propiedad importada ya no está activa.');
    else if (record.propertyCreated&&record.propertyVersion!==record.propertyVersionAtImport) blockers.push('La propiedad cambió desde la importación.');
    if (!record.clientId||record.clientStatus!=='active') blockers.push('El cliente vinculado ya no está activo.');
    else if (record.clientCreated&&record.clientVersion!==record.clientVersionAtImport) blockers.push('El cliente creado por la importación cambió.');
    for (const [key,label] of Object.entries(labels)) {
      if (clientOnly.has(key)&&!record.clientCreated) continue;
      if (key==='mortgageCount') continue;
      const count=Number(record[key]||0); if (count>0) blockers.push(`${count} ${label} impide una reversión segura.`);
    }
    const mortgageCount=Number(record.mortgageCount||0);
    if(mortgageCount>0){
      const ownMortgage=record.createdMortgageId&&record.createdMortgageVersion!=null&&record.createdMortgageStatus==='active'&&record.createdMortgageVersion===record.createdMortgageVersionAtImport&&mortgageCount===1;
      if(!record.propertyCreated||!ownMortgage)blockers.push(`${mortgageCount} hipoteca(s) impide(n) una reversión segura.`);
    }
    return {sourceRecordId:record.sourceRecordId,claimId:record.claimId,clientId:record.clientId,propertyId:record.propertyId,
      clientCreated:record.clientCreated,propertyCreated:record.propertyCreated,createdPolicyholderIds:record.createdPolicyholderIds,createdMortgageId:record.createdMortgageId,
      cancelledApprovalCount:Number(record.cancelledApprovalCount||0),eligible:blockers.length===0,blockers};
  });
  const cancelledApprovalCount=records.reduce((sum,record)=>sum+Number(record.cancelledApprovalCount||0),0);
  if (records.length!==batch.itemCount) return {canReverse:false,cancelledApprovalCount,items,blockers:['La trazabilidad del lote no coincide con el número de filas aplicado.']};
  const blockers=items.flatMap(item=>item.blockers.map(message=>`${item.sourceRecordId}: ${message}`));
  return {canReverse:blockers.length===0,cancelledApprovalCount,items,blockers};
}

export async function lockImportReversalEntities(db, agencyId, items) {
  // Parent row locks conflict with FK key-share locks, closing the gap between
  // the dependency scan and deletion if another transaction tries to attach data.
  for (const item of items) {
    await db.query('SELECT id FROM claims WHERE agency_id=$1 AND id=$2 FOR UPDATE',[agencyId,item.claimId]);
    await db.query('SELECT id FROM properties WHERE agency_id=$1 AND id=$2 FOR UPDATE',[agencyId,item.propertyId]);
    if (item.clientCreated) await db.query('SELECT id FROM clients WHERE agency_id=$1 AND id=$2 FOR UPDATE',[agencyId,item.clientId]);
    else await db.query('SELECT id FROM clients WHERE agency_id=$1 AND id=$2 FOR UPDATE',[agencyId,item.clientId]);
    if (item.createdPolicyholderIds.length) await db.query('SELECT id FROM policyholders WHERE agency_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[agencyId,item.createdPolicyholderIds]);
    if (item.createdMortgageId) await db.query('SELECT id FROM property_mortgages WHERE agency_id=$1 AND id=$2 FOR UPDATE',[agencyId,item.createdMortgageId]);
  }
}
