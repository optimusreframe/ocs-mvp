export const MAX_ONBOARDING_LOGO_BYTES = 256 * 1024;

const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const maxDataUrlLength = Math.ceil(MAX_ONBOARDING_LOGO_BYTES * 4 / 3) + 64;
const safeDataUrlPattern = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function validateOnboardingLogoFile(file) {
  if (!file || typeof file !== 'object') return 'Selecciona un archivo de logo.';
  if (!allowedTypes.has(file.type)) return 'Usa un logo PNG, JPEG o WebP.';
  if (!Number.isSafeInteger(file.size) || file.size < 1) return 'El archivo del logo está vacío o no es válido.';
  if (file.size > MAX_ONBOARDING_LOGO_BYTES) return 'El logo debe pesar 256 KiB o menos.';
  return '';
}

export function mountOnboardingLogoPreview({ input, preview, status, document = globalThis.document, createReader = () => new globalThis.FileReader() } = {}) {
  if (!input || !preview || !status || !document?.createElement || typeof createReader !== 'function') return () => {};
  let generation = 0;

  const fail = (message) => {
    status.textContent = message;
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
  };

  const onChange = () => {
    const currentGeneration = ++generation;
    const file = input.files?.[0];
    if (!file) return;
    const validationError = validateOnboardingLogoFile(file);
    if (validationError) {
      fail(validationError);
      input.value = '';
      return;
    }

    let reader;
    try {
      reader = createReader();
    } catch {
      fail('No se pudo preparar la vista previa local del logo.');
      return;
    }
    reader.onload = () => {
      if (currentGeneration !== generation) return;
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (dataUrl.length > maxDataUrlLength || !safeDataUrlPattern.test(dataUrl)) {
        fail('No se pudo validar la imagen del logo. Elige un PNG, JPEG o WebP válido.');
        return;
      }
      const image = document.createElement('img');
      image.alt = 'Vista previa local del logo';
      image.src = dataUrl;
      preview.replaceChildren(image);
      fail('Vista previa local lista. El archivo no se guarda ni se envía.');
    };
    reader.onerror = () => {
      if (currentGeneration === generation) fail('No se pudo leer el archivo del logo.');
    };
    try {
      reader.readAsDataURL(file);
    } catch {
      if (currentGeneration === generation) fail('No se pudo leer el archivo del logo.');
    }
  };

  input.addEventListener('change', onChange);
  return () => {
    generation += 1;
    input.removeEventListener?.('change', onChange);
  };
}
