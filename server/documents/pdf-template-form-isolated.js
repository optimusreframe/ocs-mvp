import { Worker } from 'node:worker_threads';
import { preparePdfTemplateFormInput, PdfTemplateFormError } from './pdf-template-form.js';

let active = 0;
const error = code => new PdfTemplateFormError(code);
// CPU/heap/deadline isolation only. This is not an OS sandbox or approval to parse customer files.
export async function runPdfTemplateFormOperation(operation, input, { signal, timeoutMs = 5000 } = {}) {
  if ((signal !== undefined && !(signal instanceof AbortSignal)) || !['inspect', 'fill'].includes(operation) || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000) throw error('PDF_TEMPLATE_INPUT');
  if (signal?.aborted) throw error('PDF_TEMPLATE_ABORTED');
  if (active >= 2) throw error('PDF_TEMPLATE_BUSY');
  const prepared = preparePdfTemplateFormInput(input, operation === 'fill');
  const worker = new Worker(new URL('./pdf-template-form-worker.js', import.meta.url), {
    workerData: { operation, input: prepared }, transferList: [prepared.bytes.buffer],
    env: {}, execArgv: [], stdout: true, stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 2 },
  });
  active++;
  worker.stdout.resume(); worker.stderr.resume();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (failure, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      worker.terminate().then(() => { active--; failure ? reject(failure) : resolve(result); }, () => { active--; reject(error('PDF_TEMPLATE_WORKER')); });
    };
    const abort = () => finish(error('PDF_TEMPLATE_ABORTED'));
    const timer = setTimeout(() => finish(error('PDF_TEMPLATE_TIMEOUT')), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    worker.once('message', message => {
      if (message?.ok === true && message.result) finish(null, message.result);
      else finish(error(typeof message?.code === 'string' && /^PDF_TEMPLATE_[A-Z_]+$/.test(message.code) ? message.code : 'PDF_TEMPLATE_WORKER'));
    });
    worker.once('error', () => finish(error('PDF_TEMPLATE_WORKER')));
    worker.once('exit', () => { if (!settled) finish(error('PDF_TEMPLATE_WORKER')); });
  });
}
