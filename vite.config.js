import { createHash } from 'node:crypto';
import { defineConfig } from 'vite';
import { createPortalEntryIsolationPlugin } from './scripts/portal-entry-isolation-plugin.js';
import { handleLocalApiProxyError } from './src/local-dev-proxy.js';
import { createLocalReadinessVitePlugin } from './scripts/local-readiness-vite-plugin.js';
import { createLocalReadinessBuildPlugin } from './scripts/local-readiness-build-plugin.js';

function productionCspPlugin() {
  return {
    name: 'ocs-production-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
          .filter(([_, attributes]) => !/(?:^|\s)src\s*=/.test(attributes))
          .map(([, , body]) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`);
        const directives = [
          "default-src 'self'",
          `script-src 'self' ${hashes.join(' ')}`.trim(),
          "style-src 'self' blob:",
          "style-src-elem 'self' blob:",
          "style-src-attr 'none'",
          "img-src 'self' data: blob:",
          "font-src 'self' data:",
          "connect-src 'self'",
          "media-src 'self' blob:",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'self'",
          "frame-src 'none'",
          "worker-src 'self' blob:",
        ];
        return {
          html,
          tags: [
            {
              tag: 'meta',
              attrs: { 'http-equiv': 'Content-Security-Policy', content: directives.join('; ') },
              injectTo: 'head-prepend',
            },
            { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
          ],
        };
      },
    },
  };
}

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
  build: { target: 'es2022' },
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
