/** Private worker observations only. No effect authority, implicit retry or external IO. */
import { withPooledTransaction } from "../db/pooled-transaction.js";
import { createDocumentFamilyInventorySnapshot as snapshot } from "./document-family-retention-inventory.js";
import { createDocumentFamilyDispositionPlan, copyDocumentFamilyDispositionInput as copy } from "./document-family-disposition-plan.js";
const worker = "00000000-0000-4000-8000-000000000019", uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i, hash = /^[a-f0-9]{64}$/, identifier = /^[a-z_][a-z0-9_]{0,62}$/;
const failure = (code) => Object.assign(Error("Document family disposition record is unavailable."), { code: "DOCUMENT_FAMILY_DISPOSITION_" + code }), bad = () => {
  throw failure("INVALID");
}, id = (v) => {
  if (typeof v !== "string" || !uuid.test(v)) bad();
  return v.toLowerCase();
};
const keys = ["kind", "private", "executionAllowed", "effectAuthorization", "durableAuthorization", "retentionStartApproved", "metadataErasureAllowed", "agencyId", "documentId", "evidenceId", "reviewId", "decisionId", "proposalFingerprint", "inventoryFingerprint", "catalogFingerprint", "reviewedCatalogFingerprint", "planningStatus", "blockers", "requirements", "retentionClock", "retentionStartAt", "eligibleAt", "disposition", "coverage", "knownObjectCount", "observationCount", "retainedTables", "unverifiedLogicalReferences", "physicalVersions", "planFingerprint"];
const requirements = ["terminal_start_approval", "metadata_policy_approval", "metadata_lineage_disposition", "durable_authorization_and_receipts", "physical_reinspection_before_effect"], logical = ["audit_object_ids", "json_payload_references", "idempotency_snapshot_references", "external_system_references"], blockers = ["review_not_accepted", "review_stale", "proposal_blocked", "blob_policy_unapproved", "document_not_archived", "document_shared", "active_holds", "foreign_references", "legacy_operation_pending", "catalog_drift", "inventory_catalog_mismatch"];
const exact = (v, names) => {
  if (!v || Array.isArray(v) || Object.keys(v).length !== names.length || Object.keys(v).some((k) => !names.includes(k))) bad();
};
function verifyDocumentFamilyDispositionPlan(raw, { agencyId, documentId } = {}) {
  try {
    const p = copy(raw);
    exact(p, keys);
    if (p.kind !== "ocs-document-family-disposition-plan-v1" || p.private !== true || ["executionAllowed", "effectAuthorization", "durableAuthorization", "retentionStartApproved", "metadataErasureAllowed"].some((k) => p[k] !== false) || p.agencyId !== agencyId || p.documentId !== documentId) bad();
    for (const k of ["agencyId", "documentId", "evidenceId", "reviewId"]) if (id(p[k]) !== p[k]) bad();
    if (p.decisionId !== null && id(p.decisionId) !== p.decisionId) bad();
    for (const k of ["proposalFingerprint", "inventoryFingerprint", "catalogFingerprint", "reviewedCatalogFingerprint", "planFingerprint"]) if (!hash.test(p[k] ?? "")) bad();
    if (!Array.isArray(p.blockers) || p.blockers.length > blockers.length || new Set(p.blockers).size !== p.blockers.length || p.blockers.some((x) => !blockers.includes(x)) || p.planningStatus !== (p.blockers.length ? "blocked" : "eligible_for_review") || JSON.stringify(p.requirements) !== JSON.stringify(requirements) || JSON.stringify(p.unverifiedLogicalReferences) !== JSON.stringify(logical) || p.retentionClock !== "unverified" || p.retentionStartAt !== null || p.eligibleAt !== null || p.disposition !== "preserve_existing_lineage" || p.coverage !== "observed_schema_and_declared_logical_only" || p.physicalVersions !== "observations_only") bad();
    if (!Number.isSafeInteger(p.knownObjectCount) || p.knownObjectCount < 0 || p.knownObjectCount > 10001 || !Number.isSafeInteger(p.observationCount) || p.observationCount < 0 || p.observationCount > 1e4 || !Array.isArray(p.retainedTables) || p.retainedTables.length > 512 || new Set(p.retainedTables).size !== p.retainedTables.length || p.retainedTables.some((x) => typeof x !== "string" || !identifier.test(x)) || JSON.stringify(p.retainedTables) !== JSON.stringify([...p.retainedTables].sort())) bad();
    const { planFingerprint, ...body } = p;
    if (snapshot(body).fingerprint !== planFingerprint) bad();
    return snapshot(p).inventory;
  } catch {
    bad();
  }
}
function capture(raw, required) {
  if (!raw || ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) bad();
  const names = Reflect.ownKeys(raw);
  if (names.some((k) => typeof k !== "string" || ![...required, "signal"].includes(k)) || required.some((k) => !Object.hasOwn(raw, k))) bad();
  const out = {};
  for (const k of names) {
    const d = Object.getOwnPropertyDescriptor(raw, k);
    if (!d.enumerable || !Object.hasOwn(d, "value")) bad();
    out[k] = d.value;
  }
  if (out.signal !== void 0 && !(out.signal instanceof AbortSignal)) bad();
  return out;
}
function createDocumentFamilyDispositionRepository({ pool, agencyId, current = () => true } = {}) {
  if (!pool || typeof pool.connect !== "function" || typeof current !== "function") throw TypeError("A private scoped worker pool is required.");
  agencyId = id(agencyId);
  const check = (signal) => {
    let live = false;
    try {
      live = current() === true;
    } catch {
    }
    if (!live) throw failure("CONTEXT_CHANGED");
    if (signal?.aborted) throw failure("ABORTED");
  };
  async function run(kind, raw) {
    const request = capture(raw, kind === "preview" ? ["documentId", "evidenceId", "reviewId"] : kind === "save" ? ["planId", "plan"] : ["documentId", "planId"]), signal = request.signal, planId = kind === "preview" ? null : id(request.planId), capturedPlan = kind === "save" ? copy(request.plan) : null, plan = kind === "save" ? verifyDocumentFamilyDispositionPlan(capturedPlan, { agencyId, documentId: id(capturedPlan.documentId) }) : null, documentId = kind === "save" ? plan.documentId : id(request.documentId), evidenceId = kind === "preview" ? id(request.evidenceId) : plan?.evidenceId, reviewId = kind === "preview" ? id(request.reviewId) : plan?.reviewId;
    check(signal);
    try {
      const out = await withPooledTransaction(pool, async (db) => {
        check(signal);
        await db.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
        await db.query("SET LOCAL lock_timeout='3000ms'");
        await db.query("SET LOCAL statement_timeout='10000ms'");
        await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, worker]);
        await db.query("SET LOCAL ROLE ocs_document_blob_retention_worker");
        check(signal);
        const context = async (e, r) => {
          const row = (await db.query("SELECT public.app_document_family_disposition_context($1,$2,$3,$4) AS context", [agencyId, documentId, e, r])).rows?.[0]?.context;
          check(signal);
          if (row === null) return null;
          const captured = copy(row);
          if (captured.agencyId !== agencyId || captured.documentId !== documentId || captured.evidence?.id !== e || captured.review?.id !== r) bad();
          return createDocumentFamilyDispositionPlan(captured);
        };
        if (kind === "preview") return context(evidenceId, reviewId);
        const result = kind === "save" ? await db.query("SELECT public.app_record_document_family_disposition_plan($1,$2,$3,$4::jsonb) AS record", [agencyId, documentId, planId, JSON.stringify(plan)]) : await db.query("SELECT public.app_read_document_family_disposition_plan($1,$2,$3) AS record", [agencyId, documentId, planId]);
        check(signal);
        const rawRecord = result.rows?.[0]?.record;
        if (rawRecord === null) return null;
        const record = copy(rawRecord);
        exact(record, ["kind", "private", "executionAllowed", "id", "agencyId", "documentId", "recordedActorId", "recordedAt", "planCurrent", "plan"]);
        if (record.kind !== "ocs-document-family-disposition-record-v1" || record.private !== true || record.executionAllowed !== false || record.id !== planId || record.agencyId !== agencyId || record.documentId !== documentId || record.recordedActorId !== worker || typeof record.recordedAt !== "string" || record.recordedAt.length > 40 || !/^\d{4}-\d\d-\d\dT/.test(record.recordedAt) || !Number.isFinite(Date.parse(record.recordedAt)) || typeof record.planCurrent !== "boolean") bad();
        record.plan = verifyDocumentFamilyDispositionPlan(record.plan, { agencyId, documentId });
        if (plan && snapshot(plan).fingerprint !== snapshot(record.plan).fingerprint) bad();
        const expected = await context(record.plan.evidenceId, record.plan.reviewId);
        if (!expected || record.planCurrent !== (expected.planFingerprint === record.plan.planFingerprint)) throw failure("CONTEXT_CHANGED");
        check(signal);
        return snapshot(record).inventory;
      });
      check(signal);
      return out;
    } catch (error) {
      check(signal);
      const codes = { "23505": "CONFLICT", "40001": "CONTEXT_CHANGED", "42501": "FORBIDDEN", "22023": "INVALID", "22P02": "INVALID", "54000": "TOO_LARGE" };
      if (["DOCUMENT_FAMILY_DISPOSITION_INVALID", "DOCUMENT_FAMILY_DISPOSITION_CONTEXT_CHANGED"].includes(error?.code)) throw failure(error.code.endsWith("INVALID") ? "INVALID" : "CONTEXT_CHANGED");
      throw failure(codes[error?.code] ?? "UNAVAILABLE");
    }
  }
  return Object.freeze({ preview: (input) => run("preview", input), save: (input) => run("save", input), read: (input) => run("read", input) });
}
export {
  createDocumentFamilyDispositionRepository,
  verifyDocumentFamilyDispositionPlan
};
