import { createHash } from 'node:crypto';

export function productionCspPlugin() {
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
