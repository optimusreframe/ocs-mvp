import {ensureFamilyFixturePolicy} from './document-family-policy-bootstrap-fixture.js';
import {pool} from './staff-shared-view-api-fixture.js';
import assert from 'node:assert/strict';import{randomUUID}from'node:crypto';
import{nativeFixture}from'./document-family-disposition-fixture.js';
import{createDocumentFamilyDispositionRepository}from'../documents/document-family-disposition-record.js';
import{createDocumentFamilyConsentRepository}from'../documents/document-family-consent.js';
export async function consentFixture(t,{genuineArchive=true,physicalObject=false,historicalObject=false,baseFixture=null}={}){
 const f=await nativeFixture(t,{genuineArchive,physicalObject,historicalObject,baseFixture});const metadata=await ensureFamilyFixturePolicy({h:f.h,reviewer:f.reviewer,dataClass:'document_metadata',retentionDays:90,legalBasis:'T2227 synthetic consent policy only'});
 const technical=createDocumentFamilyDispositionRepository({pool:f.workers,agencyId:f.agency}),plan=await technical.preview({documentId:f.document,evidenceId:f.input.evidence.id,reviewId:f.input.review.id}),record=await technical.save({planId:randomUUID(),plan});
 const blob=f.input.inventory.inventory.policy,selectors={documentId:f.document,planId:record.id,terminalFactId:f.input.inventory.inventory.archiveEvidence.latestFact.id,blobPolicyApprovalId:blob.approvalId,metadataPolicyApprovalId:metadata.id},context={dispositionInput:f.input,planRecord:record,blobPolicy:{...blob,agencyId:f.agency,dataClass:'document_blob',current:true},metadataPolicy:{agencyId:f.agency,draftId:metadata.draftId,approvalId:metadata.id,dataClass:'document_metadata',policyVersion:metadata.policyVersion,retentionDays:metadata.retentionDays,hasLegalBasis:true,approved:true,current:true},intent:{...selectors,planFingerprint:plan.planFingerprint,terminalKind:'archive_transition',disposition:'preserve_existing_lineage'}};delete context.intent.documentId;
 const repo=createDocumentFamilyConsentRepository({pool});return{...f,metadata,selectors,context,repo,record};
}
