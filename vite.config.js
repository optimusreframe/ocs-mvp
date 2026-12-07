import { productionCspPlugin } from './scripts/production-csp-plugin.js';
import { defineConfig } from 'vite';
import { createPortalEntryIsolationPlugin } from './scripts/portal-entry-isolation-plugin.js';
import { handleLocalApiProxyError } from './src/local-dev-proxy.js';
import { createLocalReadinessVitePlugin } from './scripts/local-readiness-vite-plugin.js';
import { createLocalReadinessBuildPlugin } from './scripts/local-readiness-build-plugin.js';

const repositoryName = process.env.GITHUB_REPOSITORY?.split('/')[1];
const isUserSite = repositoryName?.endsWith('.github.io');
const localApiTarget = process.env.OCS_LOCAL_API_TARGET ?? 'http://127.0.0.1:4180';
const localApiUrl = new URL(localApiTarget);
if (localApiUrl.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(localApiUrl.hostname)) {
  throw new Error('The OCS frontend dev proxy only accepts an HTTP loopback API target.');
}
const localApiProxy = {
  target: localApiTarget,
  changeOrigin: false,
  configure(proxy) {
    proxy.on('error', (_error, request, response) => {
      handleLocalApiProxyError(request, response);
    });
  },
};

export default defineConfig({
  plugins: [createPortalEntryIsolationPlugin(), productionCspPlugin(), createLocalReadinessVitePlugin(), createLocalReadinessBuildPlugin()],
  build: {
    target: 'es2022',
    rollupOptions: { input: { index: 'index.html', staff: 'staff.html' } },
  },
  base: process.env.GITHUB_ACTIONS && repositoryName && !isUserSite
    ? `/${repositoryName}/`
    : '/',
  server: {
    host: '127.0.0.1',
    proxy: {
      '/v1': { ...localApiProxy },
      '/healthz': { ...localApiProxy },
    },
  },
});
