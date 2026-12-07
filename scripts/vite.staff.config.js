import { defineConfig } from 'vite';
import { productionCspPlugin } from './production-csp-plugin.js';
import { findProductionMarkerLeaks } from './production-bundle-guard.js';

// Only the agency Staff document and its imported code belong on this origin.
function staffArtifact() {
  return {
    name: 'ocs-staff-artifact',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const entry = bundle['staff.html'];
        if (entry?.type !== 'asset' || typeof entry.source !== 'string') {
          throw new Error('Staff document is missing.');
        }
        if (!entry.source.includes('Content-Security-Policy') || !entry.source.includes('no-referrer')) {
          throw new Error('Staff document requires the shared content and referrer policies.');
        }
        const artifacts = [];
        for (const file of Object.values(bundle)) {
          if (file !== entry && !/^assets\/[\w.-]+\.(?:js|css)$/.test(file.fileName)) {
            throw new Error('Unexpected Staff artifact: ' + file.fileName);
          }
          if (file.type === 'chunk') {
            for (const id of Object.keys(file.modules)) {
              if (/\/src\/(?:bootstrap\.js|demo-bootstrap\.js|full-demo[^/]*|portal-public-entry\.js|mitigation-public-entry\.js)(?:\?|$)/.test(id)) {
                throw new Error('Separate application entry in Staff module graph: ' + id);
              }
            }
          }
          artifacts.push({ path: file.fileName, content: file.type === 'chunk' ? file.code : String(file.source) });
        }
        if (findProductionMarkerLeaks(artifacts).length) throw new Error('Development markers in Staff artifact.');
        // OIDC returns to the origin root. Both paths serve the same document.
        this.emitFile({ type: 'asset', fileName: 'index.html', source: entry.source });
      },
    },
  };
}

export default defineConfig({
  base: '/',
  publicDir: false,
  plugins: [productionCspPlugin(), staffArtifact()],
  build: {
    outDir: 'dist-staff',
    target: 'es2022',
    rollupOptions: { input: 'staff.html' },
  },
});
