import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectProductionReleaseReadiness } from '../../server/production-release-readiness.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
const output = path.resolve(directory, '../../OCS_RELEASE_GATE_MATRIX.md');
const readiness = collectProductionReleaseReadiness({ env: {} });
const checks = readiness.checks;
const humanDecisionDetails = Object.freeze({
  'D-14': ['Autoridad global de operadores', 'Definir quién puede ejecutar acciones globales del control plane, cómo se separa esa autoridad de los Admin de agencia y quién aprueba su uso.'],
  'D-15': ['Identidad de staff y verificación reforzada', 'Elegir y aprobar el proveedor OIDC y la política de MFA/step-up para el acceso del personal de cada agencia.'],
  'D-16': ['Vigencia de atestaciones y reloj confiable', 'Aprobar la antigüedad máxima de evidencia de recursos y la fuente de tiempo confiable para rechazar evidencia futura o vencida.'],
  'D-17': ['Jurisdicción y aislamiento de recursos', 'Elegir la jurisdicción de nube y confirmar los límites del entorno dedicado por agencia, incluida base, storage y plano de control.'],
  'D-18': ['Continuidad, retención y guardias', 'Aprobar objetivos de recuperación, política de retención, responsables de guardia y cobertura operativa ante incidentes.'],
  'D-19': ['Proveedores de servicios y presupuesto', 'Aprobar proveedores por función y límites de gasto por agencia para infraestructura, mensajería, email y uso de IA.'],
});

const gateDetails = {
  'application.configuration': {
    owner: 'Ingeniería de plataforma + responsable del despliegue de la agencia (asignar por tenant)',
    dependency: 'Configuración productiva por agencia y referencias de proveedores aprobadas',
    closure: 'El parser productivo acepta una configuración revisada y sin secretos visibles para una agencia; los secretos se resuelven en runtime y no se copian a esta matriz.',
    evidence: 'Resultado saneado de validación de configuración, referencia firmada al despliegue de agencia y evidencia de binding al entorno dedicado.',
  },
  'application.tenant_deployment_manifest': {
    owner: 'Ingeniería del control plane + seguridad de plataforma',
    dependency: 'Autoridad autenticada del control plane e inventario dedicado de agencias',
    closure: 'Un manifiesto versionado y autenticado vincula agencia, generación de despliegue, release, runtime, origen y recursos exclusivos; manipulación y generaciones vencidas fallan en forma segura.',
    evidence: 'Verificación de manifiesto firmado, pruebas de binding de recursos, evidencia append-only de ciclo de vida y registro activo de la agencia.',
  },
  'application.worker_runtime_leases': {
    owner: 'Ingeniería del control plane + responsables de API y workers por agencia',
    dependency: 'Inventario autenticado de despliegues activos y ledger durable de leases por proceso',
    closure: 'El control plane identifica cada API/worker esperado y prueba que posee un lease vigente y cercado para la misma agencia, runtime, generación y política; workers faltantes, duplicados o vencidos bloquean readiness.',
    evidence: 'Cobertura agregada derivada del manifiesto firmado y del ledger de leases; pruebas de expiración, renovación, promoción y fencing sin IDs de tenants ni secretos.',
  },
  'application.resource_readiness_attestation': {
    owner: 'Ingeniería de plataforma + responsable de cada proveedor de infraestructura',
    dependency: 'Adapters de proveedor, raíces de confianza y recursos reales de agencia; la verificación externa requiere autorización',
    closure: 'Atestaciones confiables vinculan la agencia, generación y IDs exactos de recursos; se rechaza evidencia inválida, vencida, discordante o repetida.',
    evidence: 'Atestaciones de readiness firmadas por el proveedor y salida del verificador por recurso dedicado, sin payloads sensibles en informes.',
  },
  'application.resource_attestation_policy': {
    owner: 'Seguridad de plataforma + aprobador humano de política (falta identificar autoridad)',
    dependency: 'Aprobación humana de antigüedad máxima y fuente de reloj confiable',
    closure: 'La antigüedad máxima aprobada y la fuente de tiempo confiable quedan explícitas; las pruebas rechazan evidencia vencida/futura y verifican el cutoff.',
    evidence: 'Registro de aprobación, versión de política, evidencia de reloj confiable y pruebas de límites aprobadas.',
  },
  'application.resource_attestation_key_lifecycle': {
    owner: 'Seguridad de plataforma + responsable de custodia de claves por agencia',
    dependency: 'Servicio de custodia dedicado por agencia y bootstrap autorizado',
    closure: 'Cada agencia tiene registro explícito de claves, rotación con doble firma, historial append-only de referencias, revocación y acceso de recuperación probado.',
    evidence: 'Referencia de custodia (nunca la clave), recibos firmados de bootstrap/rotación, verificación del ledger y pruebas de compromiso/recuperación.',
  },
  'application.resource_attestation_recovery_authority': {
    owner: 'Seguridad de plataforma + autoridad de recuperación independiente',
    dependency: 'Claves de recuperación independientes por agencia y proceso de custodia aprobado',
    closure: 'La autoridad de recuperación es independiente de la clave comprometida; el cutoff firmado es durable y la evidencia antigua sigue cercada tras la recuperación.',
    evidence: 'Prueba de autoridad independiente, eventos append-only de cutoff/recuperación y prueba negativa que impide a la clave comprometida recuperarse a sí misma.',
  },
  'tenant_backup_restore.provider_coverage': {
    owner: 'Responsable de backups + responsable de despliegue de agencia',
    dependency: 'Inventario autenticado de agencias activas y un destino de restore dedicado por agencia',
    closure: 'Cada agencia activa se vincula a exactamente un proveedor de restore vigente y dedicado, ligado a su deployment/base firmados; destinos vencidos, faltantes, duplicados o sin asignar se rechazan.',
    evidence: 'Reporte agregado de cobertura y evidencia firmada del binding por agencia en el control plane; sin IDs de tenant ni secretos.',
  },
  'application.static_composition': {
    owner: 'Ingeniería de plataforma + revisor de seguridad de aplicación',
    dependency: 'Composición estática revisada y configuración productiva de la agencia',
    closure: 'Cada runtime de agencia resuelve a una composición productiva explícita y revisada; selectores no registrados y defaults de provider fallan en forma segura.',
    evidence: 'Revisión del registry de composiciones, pruebas de límite productivo y evidencia del binding selector-manifiesto.',
  },
  'database.schema_parity': {
    owner: 'Operaciones de base de datos/plataforma',
    dependency: 'Acceso autorizado a la base productiva y ventana de migración',
    closure: 'La base dedicada de la agencia coincide con migraciones/checksums revisados e índices, constraints, roles y permisos requeridos.',
    evidence: 'Reporte saneado de paridad de esquema y ledger de migración por cada entorno autorizado.',
  },
  'identity_provider': {
    owner: 'Identidad/seguridad de plataforma + administrador de identidad de agencia',
    dependency: 'Proveedor de identidad OIDC aprobado y registro de aplicación de la agencia',
    closure: 'El login integral valida issuer, audience, claves, redirect, claims MFA, sesión, membership de agencia, rol, logout y rotación de claves.',
    evidence: 'Reporte autorizado de prueba OIDC y revisión de configuración sin tokens, secretos ni datos personales.',
  },
  'secret_custody': {
    owner: 'Seguridad/operaciones de plataforma',
    dependency: 'Gestor de secretos aprobado, referencias por agencia y política de acceso',
    closure: 'Las referencias requeridas se resuelven con privilegio mínimo, rotación, revocación y auditoría; no aparecen secretos en logs ni bundle cliente.',
    evidence: 'Auditoría de política/acceso al gestor y recibos saneados de resolución/rotación en runtime.',
  },
  'private_storage': {
    owner: 'Seguridad de storage/plataforma + responsable del despliegue de agencia',
    dependency: 'Object storage privado dedicado y credenciales de proveedor aprobadas',
    closure: 'Carga, lectura, exportación, retención, borrado y restore usan storage privado ligado a la agencia; se rechaza acceso cruzado y URL pública.',
    evidence: 'Atestación del binding de storage, pruebas ACL/entre tenants, recibos de ciclo de vida y verificación saneada de acceso privado.',
  },
  'tenant_backup_restore': {
    owner: 'Responsable de backups/operaciones + dueño de datos de agencia + aprobador de release',
    dependency: 'Destino real de backup por agencia y ventana de ensayo autorizada',
    closure: 'Un ensayo integral verifica binding firmado de deployment/base, recuperación ante crash, cancelación, cleanup idempotente, recibo de cleanup y zeroización de buffers descifrados.',
    evidence: 'Informe del ensayo con recibos de restore/cleanup, tiempo de recuperación y firma del dueño de agencia; sin contenido de clientes en el informe.',
  },
  'runtime_operations': {
    owner: 'Líder SRE/operaciones + responsable de incidentes de seguridad',
    dependency: 'Monitoreo, paging, runbooks y cobertura operativa productivos',
    closure: 'Salud, pérdida de lease, fallos de worker, degradación de storage/DB, backup/restore y señales de seguridad tienen alertas probadas, responsables de guardia y ejercicios de incidentes/runbooks.',
    evidence: 'Resultados de pruebas de alertas/monitoreo, runbooks revisados, informe de ejercicio y cobertura de operadores identificados.',
  },
  'deployment_authorization': {
    owner: 'Aprobador humano de release designado (independiente del implementador)',
    dependency: 'Todos los gates técnicos resueltos y aprobación humana explícita',
    closure: 'Un aprobador autorizado revisa evidencia inmutable de release y firma la autorización acotada al release de la agencia nombrada.',
    evidence: 'Registro de aprobación firmado, identificador y alcance de release, autoridad del aprobador y fecha/hora.',
  },
};

const requiredLeasePolicy = (name) => name.startsWith('lease.');
const workerGate = (name) => name.startsWith('worker.') || name.startsWith('maintenance.');

function detailsFor({ name }) {
  if (gateDetails[name]) return gateDetails[name];
  if (requiredLeasePolicy(name)) return {
    owner: 'Ingeniería de runtime + responsable del despliegue de agencia (asignar por proceso)',
    dependency: 'Configuración de proceso por agencia; valores productivos esperan aprobación de despliegue',
    closure: 'Para el proceso de agencia nombrado, TTL es 300–300000 ms y heartbeat como máximo un tercio; renovación/revocación, generación vencida, timeout y fail-closed pasan bajo contención.',
    evidence: 'Validación saneada de configuración por proceso y pruebas de ciclo/concurrencia de lease contra su autoridad dedicada.',
  };
  if (workerGate(name)) return {
    owner: 'Ingeniería de workers/plataforma + responsable del despliegue de agencia (asignar por worker)',
    dependency: 'Composición revisada, despliegue de agencia firmado y configuración aprobada de proveedor/runtime',
    closure: 'El worker nombrado tiene composición estática revisada, bindings de identidad/recursos por agencia, rol de mínimo privilegio, fencing por lease, inicio/cierre/reintentos y denegación de trabajo cruzado.',
    evidence: 'Revisión del registry, validación saneada de configuración, pruebas de contrato/integración del worker, prueba de fencing y evidencia de binding de recursos.',
  };
  throw new Error(`No evidence contract is defined for readiness gate ${name}`);
}

const expectedGateCount = 47;
if (checks.length !== expectedGateCount) throw new Error(`Expected ${expectedGateCount} release gates; readiness source returned ${checks.length}.`);
if (readiness.humanDecisionGates.length !== Object.keys(humanDecisionDetails).length
  || readiness.humanDecisionGates.some(({ id, approvalRequired }) => approvalRequired !== true || !humanDecisionDetails[id])) {
  throw new Error('Every approval-required production decision must have a local review description.');
}
const names = checks.map(({ name }) => name);
if (new Set(names).size !== names.length) throw new Error('Readiness source returned duplicate gate names.');

const groups = [
  ['Aplicación y control plane', (name) => name.startsWith('application.') || name.startsWith('tenant_backup_restore.provider_coverage')],
  ['Composición y selectores de procesos', (name) => (name.startsWith('worker.') || name.startsWith('maintenance.')) && !name.startsWith('lease.')],
  ['Políticas de lease', (name) => name.startsWith('lease.')],
  ['Evidencia externa y autorización', (name) => ['database.schema_parity', 'identity_provider', 'secret_custody', 'private_storage', 'tenant_backup_restore', 'runtime_operations', 'deployment_authorization'].includes(name)],
];

const countStatus = (status) => checks.filter((gate) => gate.status === status).length;
const lines = [
  '# Matriz local de gates de release OCS',
  '',
  `Generada desde \`server/production-release-readiness.js\` con \`env: {}\`. Fecha de captura: ${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())}.`,
  '',
  `Estado actual: **${countStatus('passed')} PASS / ${countStatus('blocked')} BLOCKED / ${countStatus('not_verified')} NOT VERIFIED**; ${checks.length} gates. \`externalConnectionsAttempted=false\`. Esta captura no es evidencia productiva ni reemplaza la autoridad/validación requerida.`,
  '',
  'Arquitectura aprobada: **entorno dedicado por agencia**. Los responsables de abajo son roles sugeridos; ninguna persona/autoridad queda asignada hasta que el dueño la nombre explícitamente.',
  '',
  'Los valores de secretos, URLs privadas, datos de clientes y credenciales no se registran aquí. No se contactan servicios al generar esta matriz.',
  '',
  '## Decisiones humanas pendientes para producción',
  '',
  '| ID | Decisión | Qué debe quedar definido | Checks afectados |',
  '|---|---|---|---|',
  ...readiness.humanDecisionGates.map((decision) => `| ${decision.id} | ${humanDecisionDetails[decision.id][0]} | ${humanDecisionDetails[decision.id][1]} | ${decision.readinessChecks.map((name) => `\`${name}\``).join(', ')} |`),
  '',
  '## Resumen por grupo',
  '',
  '| Grupo | Total | PASS | BLOCKED | NOT VERIFIED |',
  '|---|---:|---:|---:|---:|',
];

for (const [group, predicate] of groups) {
  const items = checks.filter(({ name }) => predicate(name));
  lines.push(`| ${group} | ${items.length} | ${items.filter((g) => g.status === 'passed').length} | ${items.filter((g) => g.status === 'blocked').length} | ${items.filter((g) => g.status === 'not_verified').length} |`);
}

for (const [group, predicate] of groups) {
  lines.push('', `## ${group}`, '', '| Gate del evaluador | Estado | Código actual | Responsable sugerido | Dependencia | Condición verificable de cierre | Evidencia exigida |', '|---|---|---|---|---|---|---|');
  for (const gate of checks.filter(({ name }) => predicate(name))) {
    const detail = detailsFor(gate);
    lines.push(`| \`${gate.name}\` | ${gate.status.toUpperCase()} | \`${gate.code}\` | ${detail.owner} | ${detail.dependency} | ${detail.closure} | ${detail.evidence} |`);
  }
}

lines.push(
  '',
  '## Reglas de cierre',
  '',
  '- Un gate solo cambia a PASS cuando el evaluador correspondiente devuelve PASS con evidencia fresca, verificable y vinculada a la agencia/despliegue correctos.',
  '- Las pruebas sintéticas/locales prueban contratos, no verifican servicios o infraestructura productiva.',
  '- Las siete gates NOT VERIFIED requieren acceso/autoridad externa o aprobación humana; permanecen cerradas hasta autorización explícita.',
  '- La matriz no concede permiso para aprovisionar recursos, conectar cuentas, desplegar ni publicar.',
  '',
);

writeFileSync(output, lines.join('\n'), 'utf8');
const renderedRows = lines.filter((line) => line.startsWith('| `')).length;
if (renderedRows !== expectedGateCount) throw new Error(`Expected ${expectedGateCount} rendered matrix rows; wrote ${renderedRows}.`);
// Re-read the artifact so a successful exit means the local file was written and contains all gate names.
const written = readFileSync(output, 'utf8');
for (const name of names) if (!written.includes(`\`${name}\``)) throw new Error(`Generated matrix omitted ${name}.`);
process.stdout.write(JSON.stringify({ output, gates: renderedRows, passed: countStatus('passed'), blocked: countStatus('blocked'), notVerified: countStatus('not_verified'), externalConnectionsAttempted: false }) + '\n');
