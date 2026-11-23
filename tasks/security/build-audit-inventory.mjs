import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REVIEWED_AUDIT_EVENT_SHAPES } from '../../server/audit-changes.js';

const root = new URL('../../', import.meta.url);
const schema = readFileSync(new URL('server/db/migrations/001_core.sql', root), 'utf8');
const table = schema.match(/CREATE TABLE audit_events \(([\s\S]*?)\n\);/)?.[1];
if (!table) throw new Error('Could not find the audit_events base table definition.');
const columns = [...table.matchAll(/^\s{2}([a-z_]+)\s+/gm)].map(([, name]) => name);
const shapeCount = REVIEWED_AUDIT_EVENT_SHAPES.reduce((sum, item) => sum + item.shapes.length, 0);
const fieldNames = (shape) => shape.length ? shape.map((name) => `\`${name}\``).join(', ') : '— (objeto vacío)';
const rows = REVIEWED_AUDIT_EVENT_SHAPES.flatMap(({ eventType, shapes }) => shapes.map((shape, index) =>
  `| \`${eventType}\` | ${index + 1} de ${shapes.length} | ${fieldNames(shape)} |`));
const markdown = [
  '# Inventario de esquema de auditoría OCS',
  '',
  `Generado desde el contrato ejecutable local · ${new Date().toISOString().slice(0, 10)}.`,
  '',
  '> Uso interno de revisión. Este documento enumera nombres de tipos y claves permitidas; no contiene filas, valores, clientes, credenciales ni registros operativos. Es un inventario del esquema, no una decisión de clasificación legal, plazo de conservación, eliminación o residencia.',
  '',
  `- Tipos de evento revisados: **${REVIEWED_AUDIT_EVENT_SHAPES.length}**.`,
  `- Variantes exactas de la forma changes: **${shapeCount}**.`,
  `- Columnas de base de \`audit_events\`: ${columns.map((name) => `\`${name}\``).join(', ')}.`,
  '- La aplicación y PostgreSQL validan una forma exacta por evento; los sinks SQL directos también tienen contratos cerrados.',
  '- El inventario no determina la clasificación de identificadores enlazables (agencia, actor, objeto y request) ni el plazo que deben conservarse.',
  '- La forma de `claim.transitioned` permite un campo de motivo en una variante. La finalidad operativa, acceso y conservación del texto requieren revisión competente.',
  '',
  '## Formas permitidas por evento',
  '',
  '| Evento | Variante | Claves permitidas en `changes` |',
  '|---|---:|---|',
  ...rows,
  '',
  '## Decisiones para revisión competente',
  '',
  '- Clasificar los identificadores y cada familia de metadata, incluida su capacidad de vincularse a un expediente.',
  '- Resolver plazos por categoría, inicio del cómputo, retenciones legales, bloqueo de eliminación y método verificable de eliminación.',
  '- Definir acceso al historial, exportación, monitoreo de accesos y separación del rol de retención respecto del rol web append-only.',
  '- Determinar cómo migrar o evaluar un historial legado sin leer datos reales fuera de un entorno expresamente autorizado.',
  '',
  '## Fuente de verdad y limitación',
  '',
  'Los nombres de evento y sus formas provienen de `server/audit-changes.js`; las columnas provienen de `server/db/migrations/001_core.sql`. El registro SQL cerrado de eventos se contrasta con JavaScript en `server/test/audit-changes.test.js`. La existencia de un contrato no demuestra que los datos históricos cumplan la forma, ni que exista un calendario de retención aprobado.',
  '',
].join('\n');
const output = fileURLToPath(new URL('tasks/security/audit-event-inventory.generated.md', root));
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, markdown, 'utf8');
process.stdout.write(`Inventario local generado: ${REVIEWED_AUDIT_EVENT_SHAPES.length} tipos, ${shapeCount} formas, ${columns.length} columnas.\n`);
