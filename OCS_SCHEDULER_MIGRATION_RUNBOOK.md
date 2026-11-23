# Runbook interno OCS — scheduler y migraciones

**Estado:** borrador operativo local; no autoriza despliegues, cuentas, credenciales ni servicios.  
**Última revisión:** 2026-11-02.  
**Regla:** cualquier dato usado en estas verificaciones es sintético. No usar claims ni documentos de clientes.

## Alcance y gates actuales

Este documento cubre el scheduler de automatizaciones y la verificación local de backup/restauración y migraciones. Hoy:

- `npm run db:migrate` usa `assertOcsLocalAdminMigrationDatabaseUrl` y solo admite la base local/loopback. No es una herramienta de migración de producción.
- `npm run db:backup:rehearsal` exige `OCS_RUNTIME=local-development`, fija un Docker context local verificado y crea una base disposable con registros sintéticos; verifica restauración de PostgreSQL y storage privado y limpia sus recursos.
- El API productivo comprueba parity exacta de nombres y checksums de migración antes de aceptar tráfico. El migrador es forward-only: checksum distinto o archivo aplicado ausente detiene la corrida antes de aplicar archivos nuevos.
- El worker de automatización solo arranca con `OCS_RUNTIME=local-development`, una agencia explícita, una DB loopback y una identidad local activa. No hay worker productivo registrado.
- Por tanto, OCS **no está listo para un cutover real**. No existe aquí un migrador de producción, pipeline de secreto/aprobación, backup de tenant real, entorno staging conectado ni política de compatibilidad de esquema para rollback de aplicación.

## Procedimiento de verificación local

Ejecutar desde la raíz del repo y guardar únicamente salida minimizada, sin URLs ni secretos:

1. Ejecutar `npm run check:release-readiness`. En el estado actual debe salir `blocked` con código 1; resume bloqueos estáticos sin abrir infraestructura ni mostrar valores de entorno. No convertir su resultado en una señal de disponibilidad productiva.
2. Confirmar que el tree/branch de trabajo corresponde al release candidato y que no hay `.md` internos incluidos en Git: `node scripts/check-no-markdown-in-git.js`.
3. Validar integridad/parity local de migraciones. En una base desechable, el API test runner aplica las migraciones desde cero: `OCS_TEST_NAME_PATTERN='automation rules persist as tenant drafts|OpenAPI parses and gives each operation a unique ID' npm run test:api`.
4. Ejecutar la prueba destructiva solo en recursos disposable creados por el propio ensayo: `npm run db:backup:rehearsal`. El ensayo verifica recuperación sintética; no respalda ni restaura el demo local ni datos reales.
5. Verificar límites del scheduler: `npm run test:automation-schedule-worker`, contratos del API/OpenAPI y autorización, y `npm run test:ui-contracts`.
6. Compilar y aplicar los gates estáticos: `npm run build`, `git diff --check` y `node scripts/check-no-markdown-in-git.js`.
7. Worker local (solo tras aprobación operativa para esa agencia demo): asegurar que API, capability e identidad estén configurados; arrancar con `npm run dev:automation-schedule-worker`; detener con SIGINT/SIGTERM y confirmar salida `stopped`. No imprimir env vars, IDs ni tokens. No arrancar workers de producción: el entrypoint productivo no está registrado.

### Abortar la verificación

Detener y no continuar si ocurre cualquiera:

- Docker context no es local o aparecen overrides `DOCKER_HOST`, `DOCKER_TLS_VERIFY` o `DOCKER_CERT_PATH`.
- Base objetivo no es loopback/disposable, migración/checksum difiere, archivo aplicado falta, fixture no es sintético, restore fingerprint/RLS/storage difiere, o una rutina de limpieza falla.
- Aparece un ID, token, secreto o contenido de claim en logs.
- Scheduler tiene un lease vencido, expiraciones sin transición o fallos sin revisar; no iniciar worker para ocultar el indicador.
- Bundle/Markdown guard/build/API/worker test falla.

No “arreglar” drift editando o borrando un SQL ya aplicado. Restaurar el archivo histórico idéntico y crear una migración nueva forward-only. No reintentar sobre la misma base si el resultado de cleanup no se confirmó.

## Gates requeridos antes de un staging/cutover real

Estos son pendientes de arquitectura y autorización, no comandos disponibles hoy:

1. Aprobar un ambiente staging aislado y un responsable humano de release; mantener credenciales separadas y no copiarlas en archivos/logs.
2. Incorporar backup real cifrado, con inventory de writers, artefacto verificable, retención, custodia de claves y ensayo de restauración del mismo ambiente. El ensayo sintético local no satisface este gate.
3. Diseñar y probar un migrador de producción de privilegio mínimo que aplique un release revisado, serialice ejecuciones, capture salida minimizada y detenga el deploy ante error. `db:migrate` local no se puede usar para esto.
4. Establecer compatibilidad de esquema por versión antes de habilitar rollback de aplicación. La readiness actual exige parity exacta; después de agregar una migración, un build anterior puede rechazar el esquema. No desplegar migración hasta tener una estrategia expand/contract y política de recuperación demostrada.
5. Ejecutar rehearsals en staging: backup → migración → parity → smoke de lectura/escritura sintética → worker pausado → worker canario con presupuesto/tenant aprobado → pausa y recuperación. Acordar umbrales, observador y criterio de aborto con responsables humanos.
6. Si una migración productiva falla, preservar logs minimizados, detener tráfico/worker según runbook de deploy, restaurar servicio solo por el mecanismo aprobado. No correr SQL inverso ni alterar `schema_migrations` manualmente; preparar una nueva migración correctiva forward-only.
7. Tras éxito, verificar parity/checksum exactos, queue metrics, errores, worker heartbeat real (hoy no existe), retención y aislamiento tenant. No inferir liveness a partir de contadores agregados.

## Recuperación y rollback

- **Antes de migrar:** con backup verificado, se puede abortar el release y mantener aplicación/esquema actual.
- **Después de migrar:** rollback de datos no está implementado ni aprobado. Mantener el esquema expandido, pausar el scheduler y corregir mediante una nueva migración forward-only.
- Rollback de binario solo es admisible cuando una prueba demuestre compatibilidad del binario anterior con el esquema posterior. Hoy la parity estricta no permite afirmarlo; el gate sigue cerrado.
- Nunca ejecutar `npm run start:production`, iniciar servicios externos o publicar GitHub Pages como parte de un rehearsal local.

## Evidencia registrada

En T-237 `npm run db:backup:rehearsal` pasó contra su cluster Docker disposable local: migraciones, RLS, fingerprints de filas y storage sintético se compararon tras restauración. Esta evidencia prueba el mecanismo sintético y nada más.
