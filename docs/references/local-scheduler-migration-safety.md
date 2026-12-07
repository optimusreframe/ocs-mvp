# Referencia local OCS: scheduler y migraciones

Guía de verificación con datos sintéticos. No autoriza cuentas, servicios, migraciones ni despliegues productivos.

## Estado y límites actuales

- `npm run db:migrate` exige una URL local/loopback y aplica migraciones forward-only. El API comprueba paridad exacta de nombres/checksums y se detiene ante drift. No es una herramienta de migración de producción.
- `npm run db:backup:rehearsal` requiere `OCS_RUNTIME=local-development`, Docker local y una base disposable sintética; ensaya restore de PostgreSQL/storage privado y limpia el fixture. No cubre datos reales.
- El código implementa leases de runtime y supervisión de heartbeat por proceso. El manifiesto/control plane incluye `automationSchedule`; el worker de automatización tiene composición productiva vacía y el entrypoint disponible está limitado a `local-development`.
- Readiness bloquea el inventario de leases productivos: falta un inventario autenticado y vigente de despliegues/procesos. Las métricas agregadas de cola (`queued`, `due`, `leased`, `staleLeases`, `observedAt`) no acreditan un heartbeat real de worker en operación productiva. Los contadores agregados no prueban liveness. Se requiere evidencia operacional del proceso esperado y renovación de lease ligada a agencia, runtime, generación y despliegue.

## Comprobaciones locales

Ejecutar desde la raíz y guardar solo salida minimizada:

1. `npm run check:release-readiness`: sin configuración externa debe salir `blocked` con código 1. No indica disponibilidad productiva.
2. `node scripts/check-no-markdown-in-git.js`: comprobar la selección/documentación del candidato.
3. En una DB desechable: `OCS_TEST_NAME_PATTERN='automation rules persist as tenant drafts|OpenAPI parses and gives each operation a unique ID' npm run test:api`.
4. `npm run db:backup:rehearsal`: solo recursos disposable creados por el ensayo.
5. `npm run test:automation-schedule-worker`, contratos API/OpenAPI y autorización, y `npm run test:ui-contracts`.
6. `npm run build`, `git diff --check` y `node scripts/check-no-markdown-in-git.js`.
7. Worker local solo con aprobación para la agencia demo: `npm run dev:automation-schedule-worker`; detener con SIGINT/SIGTERM y confirmar `stopped`. No imprimir variables, IDs o tokens.

Abortar si Docker no es local o hay `DOCKER_HOST`, `DOCKER_TLS_VERIFY` o `DOCKER_CERT_PATH`; DB no loopback/disposable; fixture no sintético; migración/checksum, restore fingerprint/RLS/storage o cleanup difieren; aparecen IDs, secretos o contenido de claim en logs; scheduler tiene lease vencido, expiraciones sin transición o fallos pendientes; o falla guard/build/test. No tapar un lease vencido arrancando el worker ni reintentar sobre la misma base sin confirmar cleanup. No editar ni borrar un SQL aplicado; restaurar el archivo histórico idéntico y crear una migración nueva forward-only.

## Gates aún requeridos

Antes de staging/cutover hacen falta aprobación humana y staging aislado; credenciales separadas; backup real cifrado, verificable, con inventario de writers, retención, custodia de claves y restore del mismo entorno; y un migrador productivo revisado, de mínimo privilegio, serializado, con salida minimizada y deploy detenido ante error. Definir compatibilidad expand/contract y recuperación antes de rollback. Ensayar backup → migración → paridad → smoke sintético → worker pausado/canario acotado → recuperación, con presupuesto, tenant, umbrales y responsables aprobados. Tras éxito validar checksums, errores, métricas, retención, aislamiento y heartbeat real del proceso esperado mediante lease/observación operativa. No inferir liveness a partir de contadores agregados. Los fallos se recuperan solo por mecanismo aprobado. No correr SQL inverso ni alterar `schema_migrations` manualmente; una corrección usa migración forward-only.

El ensayo local de backup/restore cubre solo datos sintéticos. Rollback de datos no está implementado ni aprobado; rollback de binario requiere prueba de compatibilidad con el esquema posterior. Nunca ejecutar `npm run start:production`, iniciar servicios externos ni publicar GitHub Pages como parte de una verificación local.
