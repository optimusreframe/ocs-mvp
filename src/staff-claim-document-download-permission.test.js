import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./staff-claim-document-panel.js', import.meta.url), 'utf8');
const cancelPendingDownload = source.match(/function cancelPendingDownload\(\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
const downloadDocument = source.match(/async function downloadDocument\(item\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
const item = Object.freeze({ id: 'document-download-a', fileName: 'synthetic-estimate.pdf' });

function makeRunner(client, { deny = false } = {}) {
  const state = { capabilities: ['documents.read'], busy: false, error: '', message: '' };
  let downloadGeneration = 0;
  let downloadAbortController = null;
  let downloadObjectUrl = '';
  let downloadRevokeTimer = null;
  let disposed = false;
  let timerCallback = null;
  let timerCancelled = false;
  const created = [];
  const revoked = [];
  const clicked = [];
  const rendered = [];
  const fakeURL = { createObjectURL: () => { const url = 'blob:synthetic-download'; created.push(url); return url; }, revokeObjectURL: url => { revoked.push(url); } };
  const fakeDocument = {
    body: { append: link => { link.attached = true; } },
    createElement: () => ({ click() { clicked.push(this.href); }, remove() { this.removed = true; } }),
  };
  const run = new Function('client', 'state', 'render', 'handleUnauthorized', 'globalThis', 'document', 'URL', 'setTimeout', 'clearTimeout', `
const familyBusy=()=>false,intakeBusy=()=>false,artifactBusy=()=>false,metadataBusy=()=>false,artifacts=null;

    let downloadGeneration = 0, downloadAbortController = null, downloadObjectUrl = '', downloadRevokeTimer = null, disposed = false;
    const claimId = 'claim-download-a';
    const hasCapability = capability => state.capabilities.includes(capability);
    function cancelPendingDownload() { ${cancelPendingDownload.match(/\{([\s\S]*)\n  \}/)?.[1] ?? ''} }
    function redactDocumentReadState(message) { cancelPendingDownload(); state.busy = false; state.capabilities = []; state.error = message; }
    ${downloadDocument}
    return { downloadDocument, cancelPendingDownload, revokeForDispose() { disposed = true; cancelPendingDownload(); }, get signal() { return downloadAbortController?.signal; } };
  `)(client, state, () => rendered.push('render'), () => {}, { confirm: () => true }, fakeDocument, fakeURL, callback => { timerCallback = callback; return 11; }, () => { timerCancelled = true; });
  return { run, state, created, revoked, clicked, rendered, fireTimer: () => timerCallback?.(), get timerCancelled() { return timerCancelled; } };
}

test('late bytes after panel invalidation never create a download URL or click a link', async () => {
  let resolveBytes;
  const pending = new Promise(resolve => { resolveBytes = resolve; });
  let signal;
  const result = makeRunner({ downloadClaimDocument(_claimId, _item, options) { signal = options.signal; return pending; } });
  const download = result.run.downloadDocument(item);
  assert.equal(signal.aborted, false);
  result.run.revokeForDispose();
  assert.equal(signal.aborted, true);
  resolveBytes({ size: 5 });
  await download;
  assert.deepEqual(result.created, []);
  assert.deepEqual(result.clicked, []);
});

test('download 403 revokes document read state and does not create a temporary URL', async () => {
  const denied = Object.assign(new Error('Document download denied.'), { status: 403 });
  const result = makeRunner({ async downloadClaimDocument() { throw denied; } });
  await result.run.downloadDocument(item);
  assert.deepEqual(result.state.capabilities, []);
  assert.match(result.state.error, /Document download denied/);
  assert.deepEqual(result.created, []);
  assert.deepEqual(result.clicked, []);
  assert.equal(result.state.busy, false);
});

test('authorized download clicks once and revokes the temporary URL when the panel is disposed', async () => {
  const result = makeRunner({ async downloadClaimDocument() { return { size: 5 }; } });
  await result.run.downloadDocument(item);
  assert.deepEqual(result.created, ['blob:synthetic-download']);
  assert.deepEqual(result.clicked, ['blob:synthetic-download']);
  assert.equal(result.state.message, 'Descarga local iniciada.');
  result.run.revokeForDispose();
  assert.deepEqual(result.revoked, ['blob:synthetic-download']);
  assert.equal(result.timerCancelled, true);
});

test('authorized download revokes its temporary URL after the bounded browser handoff', async () => {
  const result = makeRunner({ async downloadClaimDocument() { return { size: 5 }; } });
  await result.run.downloadDocument(item);
  result.fireTimer();
  assert.deepEqual(result.revoked, ['blob:synthetic-download']);
});
