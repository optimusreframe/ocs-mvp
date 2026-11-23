/** Private pure planning model. All authority remains false; catalog coverage is observed, never exhaustive. */
import { createDocumentFamilyInventorySnapshot as snapshot } from "./document-family-retention-inventory.js";
import { verifyDocumentFamilyProposal } from "./document-family-proposal-evidence.js";
import { verifyDocumentFamilyReviewProjection } from "./document-family-review.js";
import { reviewedDocumentFamilyDispositionCatalog as reviewedCatalog } from "./document-family-disposition-catalog-baseline.js";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i, hash = /^[a-f0-9]{64}$/, name = /^[a-z_][a-z0-9_]{0,62}$/;
const fail = () => {
  throw Object.assign(Error("Document family disposition plan is unavailable."), { code: "DOCUMENT_FAMILY_DISPOSITION_INVALID" });
};
const exact = (v, keys) => {
  if (!v || Array.isArray(v) || Object.keys(v).length !== keys.length || Object.keys(v).some((k) => !keys.includes(k))) fail();
};
const id = (v) => {
  if (typeof v !== "string" || !uuid.test(v)) fail();
  return v.toLowerCase();
}, integer = (v, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  if (!Number.isSafeInteger(v) || v < min || v > max) fail();
};
const timestamp = (v) => {
  if (typeof v !== "string" || v.length > 40 || !/^\d{4}-\d\d-\d\dT/.test(v) || !Number.isFinite(Date.parse(v))) fail();
};
function copy(raw) {
  let nodes = 0;
  const seen = /* @__PURE__ */ new WeakSet();
  function visit(v, depth) {
    if (++nodes > 6e5 || depth > 24) fail();
    if (v === null || typeof v === "boolean") return v;
    if (typeof v === "string") {
      if (v.length > 2048) fail();
      return v;
    }
    if (typeof v === "number") {
      if (!Number.isFinite(v)) fail();
      return v;
    }
    if (!v || typeof v !== "object" || seen.has(v)) fail();
    seen.add(v);
    const array = Array.isArray(v);
    if (array ? Object.getPrototypeOf(v) !== Array.prototype : ![Object.prototype, null].includes(Object.getPrototypeOf(v))) fail();
    const keys = Reflect.ownKeys(v);
    if (array && (v.length > 10001 || keys.length !== v.length + 1)) fail();
    const out2 = array ? [] : {};
    for (const k of keys) {
      if (array && k === "length") continue;
      const d = Object.getOwnPropertyDescriptor(v, k);
      if (typeof k !== "string" || !Object.hasOwn(d, "value") || !d.enumerable || ["__proto__", "constructor", "prototype"].includes(k) || array && !/^(0|[1-9]\d*)$/.test(k)) fail();
      out2[k] = visit(d.value, depth + 1);
    }
    return out2;
  }
  const out = visit(raw, 0);
  if (Buffer.byteLength(JSON.stringify(out)) > 16777216) fail();
  return out;
}
function catalogValue(raw) {
  exact(raw, ["kind", "foreignKeys", "logicalColumns"]);
  if (raw.kind !== "ocs-document-family-disposition-catalog-v1" || !Array.isArray(raw.foreignKeys) || raw.foreignKeys.length > 256 || !Array.isArray(raw.logicalColumns) || raw.logicalColumns.length > 128) fail();
  const keys = /* @__PURE__ */ new Set(), logical = /* @__PURE__ */ new Set();
  for (const e of raw.foreignKeys) {
    exact(e, ["table", "parent", "foreignKey", "onDelete", "columns", "parentColumns", "deferrable", "initiallyDeferred", "validated"]);
    if (![e.table, e.parent, e.foreignKey].every((x) => typeof x === "string" && name.test(x)) || !["a", "r", "c", "n", "d"].includes(e.onDelete) || !["deferrable", "initiallyDeferred", "validated"].every((k) => typeof e[k] === "boolean")) fail();
    for (const k of ["columns", "parentColumns"]) if (!Array.isArray(e[k]) || !e[k].length || e[k].length > 32 || new Set(e[k]).size !== e[k].length || e[k].some((x) => typeof x !== "string" || !name.test(x))) fail();
    if (e.columns.length !== e.parentColumns.length || keys.has(e.table + ":" + e.foreignKey)) fail();
    keys.add(e.table + ":" + e.foreignKey);
  }
  for (const e of raw.logicalColumns) {
    exact(e, ["table", "column", "type"]);
    if (![e.table, e.column].every((x) => typeof x === "string" && name.test(x)) || typeof e.type !== "string" || !e.type || e.type.length > 127 || logical.has(e.table + ":" + e.column)) fail();
    logical.add(e.table + ":" + e.column);
  }
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  raw.foreignKeys.sort((a, b) => compare(a.table, b.table) || compare(a.foreignKey, b.foreignKey));
  raw.logicalColumns.sort((a, b) => compare(a.table, b.table) || compare(a.column, b.column));
  return snapshot(raw);
}
function inventoryValue(w, agency, document) {
  exact(w, ["kind", "private", "executionAllowed", "fingerprint", "inventory"]);
  if (w.kind !== "ocs-document-family-retention-inventory-v1" || w.private !== true || w.executionAllowed !== false || !hash.test(w.fingerprint ?? "")) fail();
  const i = w.inventory;
  exact(i, ["agencyId", "documentId", "documentVersion", "visibilityRevision", "status", "visibility", "coverage", "observations", "objects", "policy", "activeHolds", "legacyIntentStates", "foreignKeyDependents", "metadataDisposition", "unboundReceiptTables", "archiveEvidence", "retentionClock", "storageInspection", "executionAllowed"]);
  if (i.agencyId !== agency || i.documentId !== document || i.coverage !== "observed_only" || i.metadataDisposition !== "review_required" || i.retentionClock !== "unverified" || i.storageInspection !== "not_performed" || i.executionAllowed !== false || !["metadata_only", "quarantined", "available_internal", "archived"].includes(i.status) || !["internal", "customer"].includes(i.visibility)) fail();
  integer(i.documentVersion, 1, 2147483647);
  integer(i.visibilityRevision, 1, 2147483647);
  if (!Array.isArray(i.observations) || i.observations.length > 1e4 || !Array.isArray(i.objects) || i.objects.length > 10001) fail();
  const observations = /* @__PURE__ */ new Map(), keys = /* @__PURE__ */ new Set(), covered = /* @__PURE__ */ new Set();
  for (const o of i.observations) {
    exact(o, ["artifactId", "ordinal", "documentRevision", "storageKey", "contentSha256", "byteSize", "mediaType", "origin"]);
    id(o.artifactId);
    integer(o.ordinal, 1, 2147483647);
    integer(o.documentRevision, 1, 2147483647);
    if (observations.has(o.artifactId) || typeof o.storageKey !== "string" || !o.storageKey || o.storageKey.length > 1024 || !hash.test(o.contentSha256 ?? "") || typeof o.mediaType !== "string" || !o.mediaType || o.mediaType.length > 127 || !["write_observation", "migration_observation"].includes(o.origin)) fail();
    integer(o.byteSize, 1, 52428800);
    observations.set(o.artifactId, o.storageKey);
  }
  for (const o of i.objects) {
    exact(o, ["storageKey", "locatorSupported", "identityConflict", "contentSha256", "byteSize", "hasCurrentReference", "artifactIds", "foreignCurrentDocumentCount", "foreignVersionObservationCount", "foreignExportCount"]);
    if (typeof o.storageKey !== "string" || !o.storageKey || o.storageKey.length > 1024 || keys.has(o.storageKey) || !["locatorSupported", "identityConflict", "hasCurrentReference"].every((k) => typeof o[k] === "boolean") || !Array.isArray(o.artifactIds)) fail();
    keys.add(o.storageKey);
    if (o.identityConflict) {
      if (o.contentSha256 !== null || o.byteSize !== null) fail();
    } else {
      if (!hash.test(o.contentSha256 ?? "")) fail();
      integer(o.byteSize, 1, 52428800);
    }
    for (const k of ["foreignCurrentDocumentCount", "foreignVersionObservationCount", "foreignExportCount"]) integer(o[k]);
    for (const a2 of o.artifactIds) {
      if (!observations.has(a2) || observations.get(a2) !== o.storageKey || covered.has(a2)) fail();
      covered.add(a2);
    }
  }
  if (covered.size !== observations.size) fail();
  if (i.policy !== null) {
    exact(i.policy, ["draftId", "policyVersion", "retentionDays", "hasLegalBasis", "approvalId", "approved"]);
    id(i.policy.draftId);
    integer(i.policy.policyVersion, 1, 2147483647);
    integer(i.policy.retentionDays, 1, 36500);
    if (typeof i.policy.hasLegalBasis !== "boolean" || typeof i.policy.approved !== "boolean" || i.policy.approved !== (i.policy.approvalId !== null)) fail();
    if (i.policy.approvalId !== null) id(i.policy.approvalId);
  }
  const a = i.archiveEvidence;
  exact(a, ["state", "latestFact", "archiveTransitionObservedAt", "retentionStartAt", "retentionStartApproved"]);
  if (!["active", "transition_observed", "archived_state_observed", "unverified"].includes(a.state) || a.retentionStartAt !== null || a.retentionStartApproved !== false) fail();
  if (a.archiveTransitionObservedAt !== null) timestamp(a.archiveTransitionObservedAt);
  if (a.latestFact !== null) {
    exact(a.latestFact, ["id", "ordinal", "documentRevision", "kind", "origin", "observedAt"]);
    id(a.latestFact.id);
    integer(a.latestFact.ordinal, 1, 2147483647);
    integer(a.latestFact.documentRevision, 1, 2147483647);
    if (!["archive_entered", "archive_left", "archive_observed"].includes(a.latestFact.kind) || !["write_observation", "migration_observation"].includes(a.latestFact.origin)) fail();
    timestamp(a.latestFact.observedAt);
  }
  if (!Array.isArray(i.foreignKeyDependents) || i.foreignKeyDependents.length > 256 || !Array.isArray(i.unboundReceiptTables) || i.unboundReceiptTables.length > 128 || new Set(i.unboundReceiptTables).size !== i.unboundReceiptTables.length || i.unboundReceiptTables.some((x) => typeof x !== "string" || !name.test(x))) fail();
  for (const f of i.foreignKeyDependents) {
    exact(f, ["table", "foreignKey", "onDelete"]);
    if (![f.table, f.foreignKey].every((x) => typeof x === "string" && name.test(x)) || !["a", "r", "c", "n", "d"].includes(f.onDelete)) fail();
  }
  for (const k of ["activeHolds", "legacyIntentStates"]) {
    if (!i[k] || Array.isArray(i[k])) fail();
    for (const [key, n] of Object.entries(i[k])) {
      if (!name.test(key)) fail();
      integer(n);
    }
  }
  const deps = /* @__PURE__ */ new Set();
  for (const d of i.foreignKeyDependents) {
    const key = d.table + ":" + d.foreignKey;
    if (deps.has(key)) fail();
    deps.add(key);
  }
  if (snapshot(i).fingerprint !== w.fingerprint) fail();
  return w;
}
const requirements = ["terminal_start_approval", "metadata_policy_approval", "metadata_lineage_disposition", "durable_authorization_and_receipts", "physical_reinspection_before_effect"];
function createDocumentFamilyDispositionPlan(raw) {
  try {
    const input = copy(raw);
    exact(input, ["agencyId", "documentId", "inventory", "evidence", "review", "dependencies"]);
    const agency = id(input.agencyId), document = id(input.documentId), current = inventoryValue(input.inventory, agency, document), e = input.evidence;
    exact(e, ["kind", "private", "executionAllowed", "id", "documentId", "recordedActorId", "recordedAt", "inventoryCurrent", "proposal"]);
    if (e.kind !== "ocs-document-family-proposal-evidence-v1" || e.private !== true || e.executionAllowed !== false || e.documentId !== document || typeof e.inventoryCurrent !== "boolean" || e.recordedActorId !== "00000000-0000-4000-8000-000000000019") fail();
    id(e.id);
    timestamp(e.recordedAt);
    exact(e.proposal, ["kind", "private", "executionAllowed", "agencyId", "documentId", "storageResourceId", "status", "reason", "inventoryFingerprint", "inventory", "knownObjectCount", "objects", "retentionStartApproved", "durableAuthorization", "objectVersionsAreObservations", "reviewRequirements", "proposalFingerprint"]);
    const proposal = verifyDocumentFamilyProposal(e.proposal, agency, e.proposal.storageResourceId);
    inventoryValue({ kind: "ocs-document-family-retention-inventory-v1", private: true, executionAllowed: false, fingerprint: proposal.inventoryFingerprint, inventory: proposal.inventory }, agency, document);
    if (typeof proposal.storageResourceId !== "string" || !proposal.storageResourceId || proposal.storageResourceId.length > 512 || !Array.isArray(proposal.objects) || !Array.isArray(proposal.reviewRequirements)) fail();
    const expected = ["retention_start_approval", "metadata_lineage_disposition", "durable_authorization_and_receipts"], pi = proposal.inventory;
    if (!pi.policy?.approved) expected.push("policy_unapproved");
    if ((pi.activeHolds.document_blob ?? 0) > 0 || (pi.activeHolds.document_metadata ?? 0) > 0) expected.push("active_document_holds");
    if (pi.objects.some((o) => o.foreignCurrentDocumentCount + o.foreignVersionObservationCount + o.foreignExportCount > 0)) expected.push("foreign_references");
    if (pi.status !== "archived") expected.push("document_not_archived");
    if (pi.visibility !== "internal") expected.push("document_shared");
    if (JSON.stringify(expected) !== JSON.stringify(proposal.reviewRequirements)) fail();
    if (proposal.status === "blocked") {
      if (!["identity_conflict", "unsupported_locator", "object_not_matched"].includes(proposal.reason) || proposal.objects.length) fail();
    } else {
      if (proposal.reason !== null || proposal.status === "no_objects" !== (pi.objects.length === 0) || proposal.objects.length !== pi.objects.length) fail();
      const observed = /* @__PURE__ */ new Set();
      for (const o of proposal.objects) {
        exact(o, ["storageKey", "objectVersion", "contentSha256", "byteSize", "artifactIds"]);
        const source = pi.objects.find((k) => k.storageKey === o.storageKey);
        if (!source || observed.has(o.storageKey) || source.identityConflict || !source.locatorSupported || o.contentSha256 !== source.contentSha256 || o.byteSize !== source.byteSize || typeof o.objectVersion !== "string" || o.objectVersion.length < 1 || o.objectVersion.length > 512 || !/^[A-Za-z0-9._~:/+=-]+$/.test(o.objectVersion) || JSON.stringify(o.artifactIds) !== JSON.stringify(source.artifactIds)) fail();
        observed.add(o.storageKey);
      }
    }
    id(input.review?.id);
    const review = verifyDocumentFamilyReviewProjection(input.review, { agencyId: agency }, { documentId: document, requestId: input.review?.id }, "read");
    if (review?.decision && review.decision.reviewerMembershipId === review.requesterMembershipId) fail();
    if (!review || review.evidenceId !== e.id || review.proposalFingerprint !== proposal.proposalFingerprint || JSON.stringify(review.reviewRequirements) !== JSON.stringify(proposal.reviewRequirements)) fail();
    const catalog = catalogValue(input.dependencies), baseline = catalogValue(copy(reviewedCatalog)), i = current.inventory, blockers = [];
    const block = (condition, code) => {
      if (condition) blockers.push(code);
    };
    block(review.state !== "accepted_for_planning", "review_not_accepted");
    block(!review.inventoryCurrent || !review.requesterCurrent || !e.inventoryCurrent || current.fingerprint !== proposal.inventoryFingerprint, "review_stale");
    block(proposal.status === "blocked" || i.objects.some((o) => o.identityConflict || !o.locatorSupported), "proposal_blocked");
    block(!i.policy?.approved || !i.policy?.hasLegalBasis, "blob_policy_unapproved");
    block(i.status !== "archived", "document_not_archived");
    block(i.visibility !== "internal", "document_shared");
    block(Object.values(i.activeHolds).some((n) => n > 0), "active_holds");
    block(i.objects.some((o) => o.foreignCurrentDocumentCount + o.foreignVersionObservationCount + o.foreignExportCount > 0), "foreign_references");
    block(Object.entries(i.legacyIntentStates).some(([s, n]) => n > 0 && !["metadata_redacted", "cancelled"].includes(s)), "legacy_operation_pending");
    block(catalog.fingerprint !== baseline.fingerprint, "catalog_drift");
    const direct = catalog.inventory.foreignKeys.filter((x) => x.parent === "documents").map(({ table, foreignKey, onDelete }) => ({ table, foreignKey, onDelete })), ordered = (a) => [...a].sort((x, y) => (x.table + ":" + x.foreignKey).localeCompare(y.table + ":" + y.foreignKey, "en"));
    block(snapshot(ordered(direct)).fingerprint !== snapshot(ordered(i.foreignKeyDependents)).fingerprint, "inventory_catalog_mismatch");
    block(i.unboundReceiptTables.some((t) => !catalog.inventory.logicalColumns.some((c) => c.table === t)), "inventory_catalog_mismatch");
    const value = { kind: "ocs-document-family-disposition-plan-v1", private: true, executionAllowed: false, effectAuthorization: false, durableAuthorization: false, retentionStartApproved: false, metadataErasureAllowed: false, agencyId: agency, documentId: document, evidenceId: e.id, reviewId: review.id, decisionId: review.decision?.id ?? null, proposalFingerprint: proposal.proposalFingerprint, inventoryFingerprint: current.fingerprint, catalogFingerprint: catalog.fingerprint, reviewedCatalogFingerprint: baseline.fingerprint, planningStatus: blockers.length ? "blocked" : "eligible_for_review", blockers: [...new Set(blockers)], requirements: [...requirements], retentionClock: "unverified", retentionStartAt: null, eligibleAt: null, disposition: "preserve_existing_lineage", coverage: "observed_schema_and_declared_logical_only", knownObjectCount: i.objects.length, observationCount: i.observations.length, retainedTables: [.../* @__PURE__ */ new Set(["documents", "audit_events", ...catalog.inventory.foreignKeys.flatMap((k) => [k.table, k.parent]), ...catalog.inventory.logicalColumns.map((k) => k.table)])].sort(), unverifiedLogicalReferences: ["audit_object_ids", "json_payload_references", "idempotency_snapshot_references", "external_system_references"], physicalVersions: "observations_only" };
    return Object.freeze({ ...snapshot(value).inventory, planFingerprint: snapshot(value).fingerprint });
  } catch {
    fail();
  }
}
export {
  createDocumentFamilyDispositionPlan
};

// Bounded plain-data capture shared by the private record boundary.
export {copy as copyDocumentFamilyDispositionInput};
