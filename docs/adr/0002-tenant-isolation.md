# ADR-0002: Tenancy y aislamiento

- **Estado:** Propuesto para aislamiento lógico del spike local. La topología productiva dedicada por agencia queda definida como dirección en ADR-0008; este ADR no aprueba un runtime compartido de producción.
- **Fecha:** 2026-10-23
- **Owners requeridos:** arquitectura y seguridad.

## Contexto

OCS debe admitir agencias aisladas. El `agency_id` no puede venir de un request como autoridad. El threat model identifica IDOR multi-tenant como riesgo crítico.

## Decisión propuesta

- Derivar el tenant de una identidad/membership autenticada en servidor.
- Aplicar scope de tenant en servicios y consultas, con PostgreSQL Row-Level Security como defensa adicional.
- Usar un rol runtime no propietario, sin `SUPERUSER` ni `BYPASSRLS`; habilitar y forzar RLS en tablas tenant-scoped.
- Definir FKs compuestas que incluyan `agency_id` para relaciones entre entidades.
- Usar transacciones breves y contexto tenant local a la transacción; limpiar implícitamente al finalizar la transacción.
- Responder de forma indistinguible para IDs inexistentes o fuera del tenant donde el contrato lo requiera.

## Evidencia del spike

`server/db/migrations/001_core.sql` fuerza RLS; `server/app.js` pone el contexto con `set_config(..., true)` dentro de transacción; `server/test/api.test.js` verifica listas A/B, ID ajeno oculto y contexto no retenido por pool.

## Riesgos abiertos

- Las pruebas actuales no cubren todos los verbos/recursos ni análisis de timing.
- El actor de demo se resuelve de un header fijo y no es una credencial autenticada.
- El actor de migración es dueño/supervisor local; los endpoints runtime deben conectarse siempre como `ocs_app`.
- Revisar políticas con tablas nuevas, jobs, vistas, particiones, backups, replicación y acceso de soporte.

## Gate de aprobación

Antes de producción: resolver autoridad de identidad/membership, pruebas negativas exhaustivas por recurso, revisión independiente de SQL/RLS y evidencia de que tareas/jobs también aplican tenant scope.
