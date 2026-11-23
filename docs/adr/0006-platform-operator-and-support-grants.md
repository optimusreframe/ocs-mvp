# ADR-0006 — Identidad global de plataforma y acceso de soporte temporal

- **Estado:** propuesta local; Gate 2 no aprobado.
- **Fecha:** 26 oct 2026.
- **Alcance:** separar autoridad de operador de plataforma de la membresía de una agencia y completar el flujo JIT de soporte con aprobación del tenant.
- **No autoriza:** issuer, proveedor, cuentas, secretos, acceso a datos reales, hosting ni operación fuera de loopback.

## Contexto

`normalizeActorContext` acepta únicamente identidades vinculadas a una membresía de agencia (`agency_admin`, `adjuster`, `assistant`, `accounting`). La migración 162 y `GET /v1/platform/session` ya añaden un registro `platform_operators` y resolución de capacidades por sesión, sin permisos de lectura/escritura directos de `ocs_app`. No existe aún provisioning autenticado/auditado de operadores ni tabla/rutas de grants. El dominio `packages/ocs-domain/src/support-grants.js` valida solicitud, revisión, activación, expiración, revocación y capacidades `claim.read`/`claim.update`, pero esas transiciones no están persistidas ni conectadas a sinks. Un header o rol demo no puede ser fuente de autoridad global. Superadmin no obtiene acceso a claims y la pantalla de Acceso temporal conserva únicamente borradores locales.

## Propuesta para revisar

1. Mantener `memberships` como única fuente de autoridad ordinaria dentro de una agencia. Un operador global debe tener un principal autenticado separado, explícitamente registrado y con capacidades de plataforma; ser `agency_admin` en cualquier tenant nunca lo convierte en operador global.
2. Separar el tipo/contexto `platform_operator` del actor de staff. Resolverlo desde una sesión verificada por el servidor y registro de operadores/capacidades; nunca aceptar actor, rol, agencia o scopes globales del cuerpo/header del cliente. La prueba local puede usar fixtures sintéticos, pero la aplicación seguirá rechazando runtimes no locales mientras no exista configuración de identidad aprobada.
3. Una solicitud JIT debe nombrar agencia, claim, razón, duración y capacidades limitadas. Solicitar no concede derechos. Un Admin activo y distinto del solicitante, perteneciente a la misma agencia, puede aprobar, denegar o reducir capacidades y duración conforme a policy tenant-scoped.
4. La aprobación no activa acceso. Un paso explícito de activación inicia el plazo corto aprobado. Expiración se comprueba en cada autorización, y revocación debe adquirir locks de grant/claim/policy para serializarse con lecturas y mutaciones.
5. El grant solo extiende `claim.read` o `claim.update` para el claim exacto y el operador solicitante. No implica `clients.read`, documentos/bytes, mortgage, email, export, portal, notas, ni acceso a otros claims. Cada endpoint protegido debe invocar un helper común con actor, tenant, claim, capacidad y hora actual dentro de la transacción.
6. Registrar eventos append-only minimizados: solicitada, aprobada/denegada, activada, usada solo si se decide explícitamente, expirada y revocada. No almacenar contenido de claim, contacto, razón extensa en snapshots de idempotencia ni tokens en el log.
7. Sin identidad global, el API responde denegado y no ofrece un fallback de Superadmin a través de tenant membership. El frontend informa “no implementado” y solo conserva drafts locales.

## Límites y controles que deben probarse

- Autoridad global no se deriva del rol de agencia ni de `X-OCS-Demo-Actor`.
- Operador de tenant A no ve ni enumera tenants/claims de B.
- Un Admin de otro tenant, el mismo solicitante o una membresía inactiva no pueden aprobar.
- Una aprobación no activa; la activación fuera de plazo falla; expirar/revocar elimina el permiso en la siguiente autorización.
- Las capacidades no se amplían durante revisión y los endpoints de documento/portal/export/mortgage siguen denegados.
- La concurrencia de revocación/expiry contra read/update no entrega datos después del cambio de autoridad.
- Replays de idempotencia vuelven a autorizar contra policy/estado vigentes y no resucitan grants revocados.
- RLS, auditoría y snapshots no permiten leer ni modificar grants de otro tenant desde `ocs_app`.

## Decisiones pendientes de Gate 2

IdP/issuer y MFA/step-up para operadores, quién los puede provisionar/suspender, separación de tareas, periodo máximo y retención legal de auditoría, mecanismo de break-glass y responsables de incidentes. Estas decisiones requieren revisión de Producto, Operaciones y Seguridad; esta propuesta no las presume.

## Consecuencias

La UI y el dominio actuales no bastan para ofrecer soporte JIT real. La implementación requiere un principal global autenticado, autorización independiente de la agencia, persistencia con RLS y auditoría, integración de decisión en cada sink permitido y pruebas negativas de aislamiento antes de cualquier piloto. Hasta entonces el estado visible permanece “No implementado”.
