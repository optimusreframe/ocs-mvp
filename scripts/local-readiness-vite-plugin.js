import { collectLocalReadinessSnapshot } from '../server/local-readiness-snapshot.js';

export function createLocalReadinessVitePlugin({ collect = collectLocalReadinessSnapshot } = {}) {
  return {
    name: 'ocs-local-offline-readiness',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        let pathname;
        try { pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname; }
        catch { next(); return; }
        if (pathname !== '/__ocs/local-readiness') { next(); return; }
        if (request.method !== 'GET') {
          response.statusCode = 405;
          response.setHeader('Allow', 'GET');
          response.end();
          return;
        }
        try {
          const snapshot = collect();
          response.statusCode = 200;
          response.setHeader('Content-Type', 'application/json; charset=utf-8');
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('X-Content-Type-Options', 'nosniff');
          response.end(JSON.stringify(snapshot));
        } catch {
          response.statusCode = 503;
          response.setHeader('Cache-Control', 'no-store');
          response.end(JSON.stringify({ error: 'offline_readiness_snapshot_unavailable' }));
        }
      });
    },
  };
}
