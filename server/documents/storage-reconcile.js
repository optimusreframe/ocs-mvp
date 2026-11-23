import { lstat, opendir, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { assertOcsLocalDatabaseUrl, assertOcsTestDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { assertRetentionObjectGuard, createPostgresRetentionObjectGuard } from '../db/retention-object-guard.js';
import { formatSafeOperationalFailure } from '../safe-operational-error.js';

const { Pool } = pg;
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const storageKeyPattern = new RegExp(`^(?:${uuid}/${uuid}/[a-f0-9]{64}\\.quarantine(?:\\.${uuid}\\.tmp)?|${uuid}/exports/${uuid}\\.csv)$`);
const agencyIdPattern=new RegExp(`^${uuid}$`);
const minGraceMs = 24 * 60 * 60 * 1000;
const defaultMaxEntries=250_000;
const defaultMaxObjects=100_000;
const defaultMaxCandidates=10_000;
const defaultMaxDeletes=250;
const defaultMaxCandidateBytes=1_000_000_000;
const localApplyAuthorization = Symbol('validated local storage reconciliation apply');

function abortError(){return Object.assign(new Error('Storage reconciliation was cancelled.'),{name:'AbortError',code:'ABORT_ERR'});}
function throwIfAborted(signal){if(signal?.aborted)throw abortError();}
function validateSignal(signal){if(signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'))throw new TypeError('Storage reconciliation signal must be an AbortSignal.');}
function validateLimit(value,label,maximum){if(!Number.isSafeInteger(value)||value<1||value>maximum)throw new RangeError(`Storage reconciliation ${label} is outside its supported bound.`);}
function addBytes(total,amount){const next=total+amount;if(!Number.isSafeInteger(next))throw new Error('Storage reconciliation byte count exceeded its safe bound.');return next;}

function validRootPath(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('Private storage root must be an absolute path.');
  const absolute = path.resolve(root);
  const relative = path.relative(process.cwd(), absolute);
  if (relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('Private storage root must be outside the application workspace.');
  }
  return absolute;
}

function validateActiveHolds(activeHolds){
  if(!Array.isArray(activeHolds)||activeHolds.some(hold=>!hold||typeof hold!=='object'||!agencyIdPattern.test(hold.agencyId)||!['document_blob','claim_export'].includes(hold.dataClass)))throw new Error('Active storage holds are invalid.');
  return new Set(activeHolds.map(hold=>`${hold.agencyId}:${hold.dataClass}`));
}

function storageKeyIsHeld(key,heldScopes){
  const agencyId=key.split('/')[0];const dataClass=key.includes('/exports/')?'claim_export':'document_blob';
  return heldScopes.has(`${agencyId}:${dataClass}`);
}

function storageKeyScope(key){
  return {agencyId:key.split('/')[0],dataClass:key.includes('/exports/')?'claim_export':'document_blob'};
}

async function listCandidateFiles(root,{signal,maxEntries,maxObjects,onObject}) {
  throwIfAborted(signal);
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error('Private storage root must be a real directory, not a symlink.');
  if ((rootInfo.mode & 0o077) !== 0) throw new Error('Private storage root permissions must exclude group and other users.');
  const realRoot = await realpath(root);
  const resolvedRootRelative = path.relative(process.cwd(), realRoot);
  if (resolvedRootRelative === '' || (!resolvedRootRelative.startsWith(`..${path.sep}`) && resolvedRootRelative !== '..' && !path.isAbsolute(resolvedRootRelative))) {
    throw new Error('Private storage root must resolve outside the application workspace.');
  }
  let entryCount=0,objectCount=0;
  const visit = async (directory, parts) => {
    throwIfAborted(signal);
    const entries=await opendir(directory);
    throwIfAborted(signal);
    for await (const entry of entries) {
      throwIfAborted(signal);
      if(++entryCount>maxEntries)throw new Error('Storage reconciliation entry limit exceeded.');
      const filePath = path.join(directory, entry.name);
      const keyParts = [...parts, entry.name];
      const key = keyParts.join('/');
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        const directoryInfo = await lstat(filePath);
        if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) continue;
        await visit(filePath, keyParts);
        continue;
      }
      if (!entry.isFile() || !storageKeyPattern.test(key)) continue;
      const fileInfo = await lstat(filePath);
      if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || (fileInfo.mode & 0o077) !== 0) continue;
      const realFile = await realpath(filePath);
      if (!realFile.startsWith(`${realRoot}${path.sep}`)) continue;
      if(!Number.isSafeInteger(fileInfo.size)||fileInfo.size<0)throw new Error('Storage reconciliation encountered an invalid object size.');
      if(++objectCount>maxObjects)throw new Error('Storage reconciliation object limit exceeded.');
      await onObject({ key, filePath, size: fileInfo.size, modifiedAt: fileInfo.mtimeMs, device: fileInfo.dev, inode: fileInfo.ino });
    }
  };
  await visit(root, []);
  throwIfAborted(signal);
  return {entryCount,objectCount};
}

/**
 * Find or remove stale, unreferenced OCS private-storage objects.
 * The caller supplies the DB snapshot of referenced storage keys. Destructive
 * mode is explicit; a 24-hour minimum grace period protects in-flight uploads.
 */
export async function reconcilePrivateStorage({ root, referencedKeys, activeHolds=[], guard, gracePeriodMs = minGraceMs, now = Date.now(), apply = false, signal, maxEntries=defaultMaxEntries, maxObjects=defaultMaxObjects, maxCandidates=defaultMaxCandidates, maxDeletes=defaultMaxDeletes, maxCandidateBytes=defaultMaxCandidateBytes }) {
  const absoluteRoot = validRootPath(root);
  validateSignal(signal);validateLimit(maxEntries,'entry limit',1_000_000);validateLimit(maxObjects,'object limit',1_000_000);validateLimit(maxCandidates,'candidate limit',100_000);validateLimit(maxDeletes,'delete limit',10_000);validateLimit(maxCandidateBytes,'candidate byte limit',10_000_000_000);throwIfAborted(signal);
  if (!Array.isArray(referencedKeys) || referencedKeys.some((key) => typeof key !== 'string')) throw new Error('Referenced storage keys must be a string array.');
  if (!Number.isFinite(gracePeriodMs) || gracePeriodMs < minGraceMs) throw new Error('Storage reconciliation requires a grace period of at least 24 hours.');
  if (!Number.isFinite(now)) throw new Error('Reconciliation clock must be a timestamp.');
  if (typeof apply !== 'boolean') throw new Error('Storage reconciliation apply mode must be an explicit boolean.');
  const referenced = new Set(referencedKeys);
  const heldScopes=validateActiveHolds(activeHolds);
  if(apply){try{assertRetentionObjectGuard(guard);}catch{throw new Error('Apply mode requires the database-backed retention object guard.');}}
  const cutoff = now - gracePeriodMs;
  const candidates=[];let candidateBytes=0;
  const scan=await listCandidateFiles(absoluteRoot,{signal,maxEntries,maxObjects,onObject:async file=>{
    if(referenced.has(file.key)||storageKeyIsHeld(file.key,heldScopes)||file.modifiedAt>cutoff)return;
    if(candidates.length>=maxCandidates)throw new Error('Storage reconciliation candidate limit exceeded.');
    const nextCandidateBytes=addBytes(candidateBytes,file.size);
    if(nextCandidateBytes>maxCandidateBytes)throw new Error('Storage reconciliation candidate byte limit exceeded.');
    candidateBytes=nextCandidateBytes;candidates.push(file);
  }});
  const deleted = [];
  let deletedBytes=0,processedCandidateCount=0,alreadyAbsentCandidateCount=0,versionChangedCandidateCount=0;
  if (apply) {
    for (const candidate of candidates) {
      throwIfAborted(signal);if(processedCandidateCount>=maxDeletes)break;processedCandidateCount++;
      let guarded,alreadyAbsent=false,versionChanged=false;
      try{guarded=await guard.runIfScopeObjectUnreferenced({...storageKeyScope(candidate.key),storageKey:candidate.key},async()=>{
        throwIfAborted(signal);
        let latest;
        try{latest=await lstat(candidate.filePath)}catch(error){if(error?.code==='ENOENT'){alreadyAbsent=true;return false;}throw error;}
        if (!latest.isFile() || latest.isSymbolicLink() || (latest.mode & 0o077) !== 0 || latest.dev !== candidate.device || latest.ino !== candidate.inode || latest.size !== candidate.size || latest.mtimeMs !== candidate.modifiedAt || latest.mtimeMs > cutoff){versionChanged=true;return false;}
        throwIfAborted(signal);
        try{await unlink(candidate.filePath)}catch(error){if(error?.code==='ENOENT'){alreadyAbsent=true;return false;}throw error;}
        return true;
      })}catch(error){if(signal?.aborted)throw abortError();throw error}
      if(guarded.status==='allowed'&&guarded.value===true){deleted.push(candidate.key);deletedBytes=addBytes(deletedBytes,candidate.size);}
      else if(guarded.status==='allowed'&&guarded.value===false){if(alreadyAbsent)alreadyAbsentCandidateCount++;}
      else if(guarded.status!=='held')throw new Error('Storage reconciliation guard returned an invalid outcome.');
      if(guarded.status==='allowed'&&versionChanged)versionChangedCandidateCount++;
    }
  }
  return { mode: apply ? 'apply' : 'dry-run',referencedKeyCount:referencedKeys.length,scannedEntryCount:scan.entryCount,scannedObjectCount:scan.objectCount,candidateCount:candidates.length,candidateBytes,processedCandidateCount,deferredCandidateCount:apply?candidates.length-processedCandidateCount:0,alreadyAbsentCandidateCount,versionChangedCandidateCount,deleted,deletedBytes,candidates:candidates.map(({key,size,modifiedAt})=>({key,size,modifiedAt})) };
}

function validateReconciliationOptions({ referencedKeys, gracePeriodMs, now, apply }) {
  if (!Array.isArray(referencedKeys) || referencedKeys.some((key) => typeof key !== 'string')) throw new Error('Referenced storage keys must be a string array.');
  if (!Number.isFinite(gracePeriodMs) || gracePeriodMs < minGraceMs) throw new Error('Storage reconciliation requires a grace period of at least 24 hours.');
  if (!Number.isFinite(now)) throw new Error('Reconciliation clock must be a timestamp.');
  if (typeof apply !== 'boolean') throw new Error('Storage reconciliation apply mode must be explicit.');
}

function validateRemoteObject(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)
    || typeof item.key !== 'string' || !storageKeyPattern.test(item.key)
    || !Number.isSafeInteger(item.size) || item.size < 0
    || !Number.isFinite(item.modifiedAt)
    || typeof item.version !== 'string' || item.version.length < 1 || item.version.length > 512
    || /[\u0000-\u001f\u007f]/.test(item.version)) {
    throw new Error('Storage reconciliation received invalid remote object metadata.');
  }
  return item;
}

/**
 * Reconcile an object store using cursor-paged listings and version-conditional
 * deletes. list() reports modifiedAt as Unix milliseconds and an opaque version
 * token; removeIfUnchanged() returns {status:'deleted'|'already_absent'|'version_changed'}.
 */
export async function reconcilePrivateStorageAdapter({ privateStorageAdapter, referencedKeys, activeHolds=[], guard, gracePeriodMs = minGraceMs, now = Date.now(), apply = false, pageSize = 250, maxPages = 1000, maxObjects=defaultMaxObjects, maxCandidates=defaultMaxCandidates, maxDeletes=defaultMaxDeletes, maxCandidateBytes=defaultMaxCandidateBytes, signal }) {
  if (!privateStorageAdapter || typeof privateStorageAdapter.list !== 'function' || typeof privateStorageAdapter.removeIfUnchanged !== 'function') {
    throw new Error('Private storage reconciliation requires paginated listing and conditional removal operations.');
  }
  validateReconciliationOptions({ referencedKeys, gracePeriodMs, now, apply });
  validateSignal(signal);validateLimit(maxObjects,'object limit',1_000_000);validateLimit(maxCandidates,'candidate limit',100_000);validateLimit(maxDeletes,'delete limit',10_000);validateLimit(maxCandidateBytes,'candidate byte limit',10_000_000_000);throwIfAborted(signal);
  if(apply){try{assertRetentionObjectGuard(guard);}catch{throw new Error('Apply mode requires the database-backed retention object guard.');}}
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1000) throw new RangeError('Storage reconciliation page size must be between 1 and 1000.');
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 10000) throw new RangeError('Storage reconciliation page limit is invalid.');

  const referenced = new Set(referencedKeys);
  const heldScopes=validateActiveHolds(activeHolds);
  const cutoff = now - gracePeriodMs;
  const candidates = [];
  const seenKeys = new Set();
  const seenCursors = new Set();
  let cursor = null,scannedObjectCount=0,candidateBytes=0;
  let pages = 0;
  for (;;) {
    if (++pages > maxPages) throw new Error('Storage reconciliation exceeded its bounded page limit.');
    throwIfAborted(signal);
    let page;
    try{page=await privateStorageAdapter.list({cursor,limit:pageSize,signal})}
    catch(error){if(signal?.aborted)throw abortError();throw error}
    throwIfAborted(signal);
    if (!page || typeof page !== 'object' || Array.isArray(page) || !Array.isArray(page.items)
      || !(page.nextCursor === null || page.nextCursor === undefined || (typeof page.nextCursor === 'string' && page.nextCursor.length <= 2048 && !/[\u0000-\u001f\u007f]/.test(page.nextCursor)))) {
      throw new Error('Private storage returned an invalid reconciliation page.');
    }
    if (page.items.length > pageSize) throw new Error('Private storage exceeded the requested reconciliation page size.');
    for (const rawItem of page.items) {
      throwIfAborted(signal);
      const item = validateRemoteObject(rawItem);
      if (seenKeys.has(item.key)) throw new Error('Private storage returned a duplicate object during reconciliation.');
      seenKeys.add(item.key);
      if(++scannedObjectCount>maxObjects)throw new Error('Storage reconciliation object limit exceeded.');
      if (!referenced.has(item.key) && !storageKeyIsHeld(item.key,heldScopes) && item.modifiedAt <= cutoff){if(candidates.length>=maxCandidates)throw new Error('Storage reconciliation candidate limit exceeded.');const nextCandidateBytes=addBytes(candidateBytes,item.size);if(nextCandidateBytes>maxCandidateBytes)throw new Error('Storage reconciliation candidate byte limit exceeded.');candidateBytes=nextCandidateBytes;candidates.push(item);}
    }
    if (page.nextCursor === null || page.nextCursor === undefined) break;
    if (!page.nextCursor || seenCursors.has(page.nextCursor)) throw new Error('Private storage returned a repeated reconciliation cursor.');
    seenCursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }

  const deleted = [];let deletedBytes=0,processedCandidateCount=0,alreadyAbsentCandidateCount=0,versionChangedCandidateCount=0;
  if (apply) {
    for (const candidate of candidates) {
      throwIfAborted(signal);if(processedCandidateCount>=maxDeletes)break;processedCandidateCount++;
      let guarded;
      try{guarded=await guard.runIfScopeObjectUnreferenced({...storageKeyScope(candidate.key),storageKey:candidate.key},()=>{throwIfAborted(signal);return privateStorageAdapter.removeIfUnchanged({storageKey:candidate.key,version:candidate.version,signal});})}
      catch(error){if(signal?.aborted)throw abortError();throw error}
      if(guarded.status==='allowed'&&guarded.value?.status==='deleted'){deleted.push(candidate.key);deletedBytes=addBytes(deletedBytes,candidate.size);}
      else if(guarded.status==='allowed'&&guarded.value?.status==='already_absent')alreadyAbsentCandidateCount++;
      else if(guarded.status==='allowed'&&guarded.value?.status==='version_changed')versionChangedCandidateCount++;
      else if(guarded.status!=='held')throw new Error('Private storage conditional removal returned an invalid outcome.');
    }
  }
  return { mode: apply ? 'apply' : 'dry-run',referencedKeyCount:referencedKeys.length,scannedEntryCount:null,scannedObjectCount,candidateCount:candidates.length,candidateBytes,processedCandidateCount,deferredCandidateCount:apply?candidates.length-processedCandidateCount:0,alreadyAbsentCandidateCount,versionChangedCandidateCount,deleted,deletedBytes,
    candidates: candidates.map(({ key, size, modifiedAt }) => ({ key, size, modifiedAt })) };
}

export async function reconcileStorageWithPool({ pool, root, privateStorageAdapter, gracePeriodHours = 24, apply = false, now = Date.now(),signal,maxEntries,maxObjects,maxCandidates,maxDeletes,maxCandidateBytes,maxPages,pageSize,maxReferences=1_000_000, [localApplyAuthorization]: authorizedLocalApply = false }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('A database pool is required to reconcile document references.');
  if (!Number.isFinite(gracePeriodHours) || gracePeriodHours < 24) throw new Error('Storage reconciliation requires a grace period of at least 24 hours.');
  if (typeof apply !== 'boolean') throw new Error('Storage reconciliation apply mode must be an explicit boolean.');
  if (apply && !authorizedLocalApply) throw new Error('Apply mode requires the validated local storage reconciliation entrypoint.');
  validateLimit(maxReferences,'database reference limit',2_000_000);
  throwIfAborted(signal);
  const { rows } = await pool.query(`SELECT storage_key AS key FROM documents WHERE storage_key IS NOT NULL
    UNION ALL SELECT storage_key AS key FROM document_versions
    UNION ALL SELECT storage_key AS key FROM claim_exports WHERE storage_key IS NOT NULL LIMIT $1`,[maxReferences+1]);
  if(rows.length>maxReferences)throw new Error('Storage reconciliation database reference limit exceeded.');
  throwIfAborted(signal);
  const holdRows=await pool.query(`SELECT agency_id AS "agencyId",data_class AS "dataClass" FROM agency_retention_holds
    WHERE status='active' AND data_class=ANY($1::text[])`,[['document_blob','claim_export']]);
  throwIfAborted(signal);
  const guard=apply?createPostgresRetentionObjectGuard({database:pool}):undefined;
  const options = { referencedKeys: rows.map((row) => row.key),activeHolds:holdRows.rows,guard,gracePeriodMs: gracePeriodHours * 60 * 60 * 1000, apply, now,signal,maxEntries,maxObjects,maxCandidates,maxDeletes,maxCandidateBytes,maxPages,pageSize };
  if (privateStorageAdapter) return reconcilePrivateStorageAdapter({ privateStorageAdapter, ...options });
  return reconcilePrivateStorage({ root, ...options });
}

export async function reconcileConfiguredLocalStorage({ apply = false, gracePeriodHours = 24,signal,maxEntries,maxObjects,maxCandidates,maxDeletes,maxCandidateBytes,maxReferences } = {}) {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Storage reconciliation is restricted to the local development runtime.');
  if (typeof apply !== 'boolean') throw new Error('Storage reconciliation apply mode must be an explicit boolean.');
  if (apply && process.env.OCS_LOCAL_STORAGE_RECONCILE_QUIESCED !== '1') {
    throw new Error('Set OCS_LOCAL_STORAGE_RECONCILE_QUIESCED=1 only after stopping every API and worker that can write private storage.');
  }
  const configuredRoot = process.env.OCS_LOCAL_DOCUMENT_ROOT;
  if (!configuredRoot) throw new Error('Set OCS_LOCAL_DOCUMENT_ROOT to the private storage directory.');
  const databaseUrl = process.env.OCS_TEST_STORAGE_RECONCILE === '1'
    ? assertOcsTestDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin')
    : assertOcsLocalDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin');
  const pool = new Pool({connectionString:databaseUrl.href,max:1,connectionTimeoutMillis:5_000,query_timeout:35_000,statement_timeout:30_000,application_name:'ocs-local-storage-reconcile'});
  try {
    return await reconcileStorageWithPool({ pool, root: configuredRoot, gracePeriodHours, apply,signal,maxEntries,maxObjects,maxCandidates,maxDeletes,maxCandidateBytes,maxReferences,[localApplyAuthorization]:true });
  } finally {
    await pool.end();
  }
}

/** Keep tenant/document storage keys out of terminal and captured process logs. */
export function summarizeStorageReconciliation(report) {
  const metric=value=>value===null||Number.isSafeInteger(value)&&value>=0;
  if (!report || !['dry-run', 'apply'].includes(report.mode) || !Number.isSafeInteger(report.candidateCount) || report.candidateCount < 0 || !Array.isArray(report.deleted)
    || !metric(report.referencedKeyCount)||!metric(report.scannedEntryCount)||!metric(report.scannedObjectCount)||!metric(report.candidateBytes)||!metric(report.processedCandidateCount)||!metric(report.deferredCandidateCount)||!metric(report.alreadyAbsentCandidateCount)||!metric(report.versionChangedCandidateCount)||!metric(report.deletedBytes)) {
    throw new Error('Storage reconciliation report is invalid.');
  }
  return {
    mode: report.mode,
    referencedKeyCount:report.referencedKeyCount,
    scannedEntryCount:report.scannedEntryCount,
    scannedObjectCount:report.scannedObjectCount,
    candidateCount: report.candidateCount,
    candidateBytes:report.candidateBytes,
    processedCandidateCount:report.processedCandidateCount,
    deferredCandidateCount:report.deferredCandidateCount,
    alreadyAbsentCandidateCount:report.alreadyAbsentCandidateCount,
    versionChangedCandidateCount:report.versionChangedCandidateCount,
    deletedCount: report.deleted.length,
    deletedBytes:report.deletedBytes,
  };
}

/** Parse bounded local CLI controls without accepting arbitrary worker options. */
export function parseStorageReconciliationArgs(argv) {
  if (!Array.isArray(argv) || argv.some((arg) => typeof arg !== 'string')) throw new Error('Storage reconciliation arguments are invalid.');
  const limits = {
    '--max-entries=': [250_000, 1_000_000],
    '--max-objects=': [100_000, 1_000_000],
    '--max-candidates=': [10_000, 100_000],
    '--max-deletes=': [250, 10_000],
    '--max-candidate-bytes=': [defaultMaxCandidateBytes, 10_000_000_000],
    '--max-references=': [1_000_000, 2_000_000],
  };
  const result = { apply: false };
  const seen = new Set();
  for (const arg of argv) {
    if (arg === '--apply' || arg === '--dry-run') {
      if (seen.has(arg)) throw new Error('Storage reconciliation mode argument is duplicated.');
      seen.add(arg);
      result.apply = arg === '--apply';
      continue;
    }
    const prefix = Object.keys(limits).find((candidate) => arg.startsWith(candidate));
    if (!prefix) throw new Error('Storage reconciliation argument is not supported.');
    if (seen.has(prefix)) throw new Error('Storage reconciliation limit is duplicated.');
    seen.add(prefix);
    const raw = arg.slice(prefix.length);
    if (!/^[1-9]\d*$/.test(raw)) throw new Error('Storage reconciliation limit is invalid.');
    const value = Number(raw);
    const [, maximum] = limits[prefix];
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error('Storage reconciliation limit is outside the supported bound.');
    result[prefix.slice(2, -1).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
  }
  if (seen.has('--apply') && seen.has('--dry-run')) throw new Error('Choose either --dry-run or --apply.');
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const controller=new AbortController();const abort=()=>controller.abort();
  process.once('SIGINT',abort);process.once('SIGTERM',abort);
  try {
    const args = parseStorageReconciliationArgs(process.argv.slice(2));
    const report = await reconcileConfiguredLocalStorage({ ...args,signal:controller.signal });
    process.stdout.write(`${JSON.stringify(summarizeStorageReconciliation(report), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(formatSafeOperationalFailure('Storage reconciliation', error));
    process.exitCode = 1;
  }finally{process.removeListener('SIGINT',abort);process.removeListener('SIGTERM',abort)}
}
