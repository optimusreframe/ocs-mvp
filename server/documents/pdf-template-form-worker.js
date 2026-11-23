import { parentPort, workerData } from 'node:worker_threads';
import { fillPdfTemplateForm, inspectPdfTemplateForm, PdfTemplateFormError } from './pdf-template-form.js';

if (!parentPort) throw new Error('PDF template parser requires its isolated worker.');
try {
  const result = workerData.operation === 'inspect' ? await inspectPdfTemplateForm(workerData.input) : workerData.operation === 'fill' ? await fillPdfTemplateForm(workerData.input) : null;
  if (!result) throw new PdfTemplateFormError('PDF_TEMPLATE_INPUT');
  parentPort.postMessage({ ok: true, result }, result.bytes ? [result.bytes.buffer] : []);
} catch (error) {
  parentPort.postMessage({ ok: false, code: error instanceof PdfTemplateFormError ? error.code : 'PDF_TEMPLATE_INVALID' });
}
