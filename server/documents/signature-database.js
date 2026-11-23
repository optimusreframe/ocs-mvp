import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { createReadStream } from 'node:fs';
import { lstat, open, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const archiveNames = new Set([
  'main.cvd','main.cld','daily.cvd','daily.cld','bytecode.cvd','bytecode.cld',
]);
const updaterMetadataNames = new Set(['freshclam.dat','mirrors.dat']);
const provenanceFileName = 'ocs-clamav-update-attestation.json';
const detachedSignaturePattern = /^(main|daily|bytecode)-(\d+)\.cvd\.sign$/;
const safeDirectoryWriteMask = 0o022;
const attestationMaxBytes = 64 * 1024;
const provenanceArchiveOrder = ['main', 'daily', 'bytecode'];

function unavailable(reason) {
  return { status: 'unavailable', reason };
}

function parseBuildTime(output) {
  const value = output.match(/^Build time:\s*(.+)$/im)?.[1]?.trim();
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

async function inspectArchive(binary, archivePath, timeoutMs) {
  try {
    const { stdout, stderr } = await execFileAsync(binary, [`--info=${archivePath}`], {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 64 * 1024,
      windowsHide: true,
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: 'C' },
    });
    const output = `${stdout}\n${stderr}`;
    const buildTime = parseBuildTime(output);
    const version = Number(output.match(/^Version:\s*(\d+)$/im)?.[1]);
    if (!buildTime || !Number.isSafeInteger(version) || version < 1) return null;
    if (archivePath.toLowerCase().endsWith('.cvd') && !/Verification OK\./i.test(output)) return null;
    return { buildTime, version };
  } catch {
    return null;
  }
}

async function hashRegularFile(filePath) {
  let handle;
  try {
    handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) return null;
    const hash = createHash('sha256');
    const stream = createReadStream(filePath, { fd: handle.fd, autoClose: false });
    for await (const chunk of stream) hash.update(chunk);
    const after = await handle.stat({ bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
      || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) return null;
    return { sha256: hash.digest('hex'), sizeBytes: Number(after.size) };
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

function exactObjectKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function decodeCanonicalBase64(value, expectedBytes = null) {
  if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || (expectedBytes !== null && bytes.length !== expectedBytes)) return null;
  return bytes;
}

function parseTrustedEd25519Key(keyMap, keyId) {
  if (!(keyMap instanceof Map) || typeof keyId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(keyId)) return null;
  const configured = keyMap.get(keyId);
  if (typeof configured !== 'string') return null;
  try {
    const key = createPublicKey(configured);
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch { return null; }
}

function canonicalAttestationPayload({ audience, issuedAt, archives }) {
  return JSON.stringify({
    schema: 'ocs-clamav-update-attestation-v1',
    issuer: 'ocs-freshclam-update-wrapper-v1',
    audience,
    issuedAt,
    archives: provenanceArchiveOrder.map((base) => archives.get(base)),
  });
}

async function verifyUpdateAttestation({
  databasePath, entries, archives, archiveInfo, archiveStats, now, maxAgeHours,
  provenancePublicKeys, provenanceAudience,
}) {
  const attestationNameCount = entries.filter((entry) => entry.name === provenanceFileName).length;
  if (attestationNameCount !== 1 || !(provenancePublicKeys instanceof Map)
    || typeof provenanceAudience !== 'string' || provenanceAudience.length < 1 || provenanceAudience.length > 160) return false;

  const attestationPath = path.join(databasePath, provenanceFileName);
  const stat = await lstat(attestationPath).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink() || (stat.mode & safeDirectoryWriteMask)
    || stat.size < 1 || stat.size > attestationMaxBytes) return false;
  let envelope;
  try {
    envelope = JSON.parse(await readFile(attestationPath, 'utf8'));
  } catch { return false; }
  if (!exactObjectKeys(envelope, ['keyId', 'payload', 'signature'])) return false;
  const publicKey = parseTrustedEd25519Key(provenancePublicKeys, envelope.keyId);
  const payloadBytes = decodeCanonicalBase64(envelope.payload);
  const signatureBytes = decodeCanonicalBase64(envelope.signature, 64);
  if (!publicKey || !payloadBytes || !signatureBytes) return false;
  const payloadText = payloadBytes.toString('utf8');
  if (!Buffer.from(payloadText, 'utf8').equals(payloadBytes)) return false;
  let payload;
  try {
    payload = JSON.parse(payloadText);
  } catch { return false; }
  if (!exactObjectKeys(payload, ['schema', 'issuer', 'audience', 'issuedAt', 'archives'])
    || payload.schema !== 'ocs-clamav-update-attestation-v1'
    || payload.issuer !== 'ocs-freshclam-update-wrapper-v1'
    || payload.audience !== provenanceAudience
    || !Number.isSafeInteger(payload.issuedAt) || payload.issuedAt > now + 5 * 60_000
    || now - payload.issuedAt > maxAgeHours * 60 * 60_000
    || !Array.isArray(payload.archives) || payload.archives.length !== archives.length) return false;

  const expectedArchives = new Map();
  for (let index = 0; index < archives.length; index += 1) {
    const archive = archives.find((item) => item.name === `${provenanceArchiveOrder[index]}.cld`)
      ?? archives.find((item) => item.name === `${provenanceArchiveOrder[index]}.cvd`);
    if (!archive) return false;
    const stats = archiveStats.get(archive.name);
    const info = archiveInfo.get(archive.name);
    const digest = await hashRegularFile(archive.path);
    if (!stats || !info || !digest || stats.size !== digest.sizeBytes) return false;
    expectedArchives.set(provenanceArchiveOrder[index], {
      name: archive.name,
      sha256: digest.sha256,
      sizeBytes: digest.sizeBytes,
      buildTime: info.buildTime,
      version: info.version,
    });
  }
  if (canonicalAttestationPayload({ audience: payload.audience, issuedAt: payload.issuedAt, archives: expectedArchives }) !== payloadText) return false;
  return verifySignature(null, payloadBytes, publicKey, signatureBytes);
}

/**
 * Fail closed unless the scanner is pointed at a protected ClamAV database
 * directory with current main/daily CVD archives.
 * CVD signatures are verified by sigtool. FreshClam's versioned detached
 * download-signature sidecars are allowed only as regular, bounded files paired
 * with a CVD; the archive's embedded signature is still verified by sigtool.
 * CLD archives are rejected until FreshClam provenance can be attested. File
 * ownership, permissions, timestamps, and sigtool metadata alone do not prove
 * that an archive was produced by the trusted updater.
 */
export async function verifyClamAvSignatureDatabase({
  databasePath = process.env.CLAMAV_DATABASE_PATH,
  maxAgeHours = process.env.CLAMAV_MAX_DATABASE_AGE_HOURS,
  sigtoolPath = process.env.SIGTOOL_BIN ?? 'sigtool',
  now = Date.now(),
  timeoutMs = 5_000,
  provenancePublicKeys = new Map(),
  provenanceAudience,
} = {}) {
  if (typeof databasePath !== 'string' || !databasePath) return unavailable('signature_database_path_required');
  const parsedMaxAge = typeof maxAgeHours === 'number' ? maxAgeHours : Number(maxAgeHours);
  if (!Number.isFinite(parsedMaxAge) || parsedMaxAge < 1 || parsedMaxAge > 48) return unavailable('signature_freshness_policy_missing');
  if (!Number.isFinite(now) || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30_000) return unavailable('signature_database_configuration_invalid');

  let directoryStat;let entries;
  try {
    directoryStat = await lstat(databasePath);
    if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory() || (directoryStat.mode & safeDirectoryWriteMask)) return unavailable('signature_database_directory_untrusted');
    entries = await readdir(databasePath, { withFileTypes: true });
  } catch { return unavailable('signature_database_unavailable'); }

  const archives=[];
  const detachedSignatures=[];
  const archiveStats=new Map();
  const basenameCounts=new Map();
  for (const entry of entries) {
    if (updaterMetadataNames.has(entry.name)) {
      const stat=await lstat(path.join(databasePath,entry.name)).catch(()=>null);
      if (!entry.isFile() || !stat?.isFile() || stat.isSymbolicLink() || (stat.mode & safeDirectoryWriteMask)) return unavailable('signature_database_entry_invalid');
      continue;
    }
    if (entry.name === provenanceFileName) {
      const stat=await lstat(path.join(databasePath,entry.name)).catch(()=>null);
      if (!entry.isFile() || !stat?.isFile() || stat.isSymbolicLink() || (stat.mode & safeDirectoryWriteMask)
        || stat.size < 1 || stat.size > attestationMaxBytes) return unavailable('signature_database_provenance_unverified');
      continue;
    }
    const detachedSignature = entry.name.match(detachedSignaturePattern);
    if (detachedSignature) {
      const stat=await lstat(path.join(databasePath,entry.name)).catch(()=>null);
      if (!entry.isFile() || !stat?.isFile() || stat.isSymbolicLink() || (stat.mode & safeDirectoryWriteMask) || stat.size < 1 || stat.size > 16 * 1024) return unavailable('signature_database_sidecar_untrusted');
      detachedSignatures.push({ archive: `${detachedSignature[1]}.cvd`, name: entry.name });
      continue;
    }
    if (!archiveNames.has(entry.name) || !entry.isFile()) return unavailable('untrusted_signature_database_entry');
    const stat=await lstat(path.join(databasePath,entry.name)).catch(()=>null);
    if (!stat?.isFile() || stat.isSymbolicLink() || (stat.mode & safeDirectoryWriteMask)) return unavailable('signature_database_archive_untrusted');
    const basename=entry.name.replace(/\.(?:cvd|cld)$/i,'');
    basenameCounts.set(basename,(basenameCounts.get(basename)||0)+1);
    archives.push({ name:entry.name,path:path.join(databasePath,entry.name) });
    archiveStats.set(entry.name, stat);
  }
  if (basenameCounts.get('main')!==1 || basenameCounts.get('daily')!==1 || basenameCounts.get('bytecode')!==1) return unavailable('required_signature_archives_missing');
  if ([...basenameCounts.values()].some(count=>count!==1)) return unavailable('duplicate_signature_archive');
  const hasClDatabases=archives.some((archive) => archive.name.endsWith('.cld'));
  for (const signature of detachedSignatures) {
    if (!archives.some((archive) => archive.name === signature.archive)) return unavailable('signature_database_sidecar_unpaired');
  }

  let dailyBuildTime=null;
  const archiveVersions=new Map();
  const archiveInfo=new Map();
  for (const archive of archives) {
    const info=await inspectArchive(sigtoolPath,archive.path,timeoutMs);
    if (!info) return unavailable('signature_archive_verification_failed');
    if (info.buildTime>now+5*60_000) return unavailable('signature_database_time_invalid');
    const base=archive.name.replace(/\.(?:cvd|cld)$/i,'');
    if(base==='daily')dailyBuildTime=info.buildTime;
    archiveVersions.set(base, info.version);
    archiveInfo.set(archive.name, info);
  }
  for (const signature of detachedSignatures) {
    const base = signature.archive.replace(/\.cvd$/i, '');
    if (signature.name !== `${base}-${archiveVersions.get(base)}.cvd.sign`) return unavailable('signature_database_sidecar_unpaired');
  }
  if (!dailyBuildTime || now-dailyBuildTime>parsedMaxAge*60*60_000) return unavailable('signature_database_stale');
  if (hasClDatabases && !await verifyUpdateAttestation({
    databasePath, entries, archives, archiveInfo, archiveStats, now,
    maxAgeHours: parsedMaxAge, provenancePublicKeys, provenanceAudience,
  })) return unavailable('signature_database_provenance_unverified');
  return { status:'verified', dailyBuildTime, maxAgeHours:parsedMaxAge, archiveCount:archives.length };
}
