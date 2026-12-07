/** Keep legacy global declarations intact, but activate them only for the staff/demo entry. */
export function createPortalEntryIsolationPlugin() {
  return {
    name: 'ocs-isolate-public-portal-entry', apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        if (context?.path && context.path !== '/index.html') return html;
        return html.replace(/<body\b([^>]*)>/i, (tag, attrs) => {
          if (/\bclass=/.test(attrs)) return tag.replace(/class="([^"]*)"/, 'class="$1 ocs-entry-pending"');
          return `<body${attrs} class="ocs-entry-pending">`;
        }).replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (tag, attrs, body) => {
          if (/\b(?:src|type)\s*=/i.test(attrs)) return tag;
          return `<script${attrs} type="application/x-ocs-shell" data-ocs-shell-script>${body}</script>`;
        });
      },
    },
  };
}
