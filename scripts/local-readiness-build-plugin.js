const internalReadinessScreen = /<section id="readiness" class="screen">[\s\S]*?<\/section>/;
const internalReadinessNavigation = /<button class="railbtn" title="Readiness y operaciones" data-screen="readiness">[\s\S]*?<\/button>/;

export function createLocalReadinessBuildPlugin() {
  return {
    name: 'ocs-strip-local-readiness-from-production',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('/src/full-demo-screens.html') && id.includes('raw')) {
        let html = code;
        if (code.startsWith('export default ')) {
          const encoded = code.slice('export default '.length).trim().replace(/;$/, '');
          try { html = JSON.parse(encoded); } catch { return null; }
        }
        const stripped = html.replace(internalReadinessScreen, '');
        return code.startsWith('export default ') ? `export default ${JSON.stringify(stripped)};` : stripped;
      }
      if (id.endsWith('/src/demo-route-permissions.js')) {
        return code
          .replace("'admin', 'readiness', 'superadmin'", "'admin', 'superadmin'")
          .replace("agencyAdmin: Object.freeze(['admin', 'readiness', 'import', 'offline', 'backups', 'access'])", "agencyAdmin: Object.freeze(['admin', 'import', 'offline', 'backups', 'access'])")
          .replace("  if (route === 'readiness') return 'Readiness y operaciones están reservadas para Admin en esta demo.';\n", '');
      }
      if (id.endsWith('/src/portal-preview-i18n.js')) {
        return code.replace(/^\s*\['Readiness y operaciones', 'Readiness & operations'\],?\r?\n/gm, '');
      }
      return null;
    },
    transformIndexHtml(html) {
      return html.replace(internalReadinessNavigation, '').replace(',readiness:"Readiness & operations"', '');
    },
  };
}
