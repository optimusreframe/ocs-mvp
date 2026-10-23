# Estado del contrato API frente al spike local

El OpenAPI en [`ocs-core-api-draft.yaml`](./ocs-core-api-draft.yaml) sigue siendo propuesta para revisar el producto. La API bajo `server/` es un spike de loopback, no debe tratarse como compatible ni como staging.

## Implementado y cubierto por pruebas

| Área | Rutas actuales | Evidencia |
|---|---|---|
| Salud local | `GET /healthz` | Responde modo local y declara que no hay servicios externos |
| Agencia | `GET /v1/agency` | Query bajo contexto RLS |
| Clientes | `GET/POST /v1/clients`, `GET/PATCH/DELETE /v1/clients/:clientId` | Lista cursor; create/read/edit/soft-delete; ETag; auditoría; Problem Details; aislamiento |
| Propiedades | `GET/POST /v1/properties`, `GET/PATCH /v1/properties/:propertyId` | Búsqueda/paginación cursor, lectura, edición, archivado/reactivación, ETag/versionado e idempotencia; siempre tenant scoped. No hay borrado físico. |
| Pólizas | `GET/POST /v1/policies`, `GET/PATCH /v1/policies/:policyId` | Filtros/paginación cursor, lectura con ETag, edición optimista, archivado/reactivación e idempotencia; `policyNumber` es write-only y nunca se devuelve ni se guarda en valores de auditoría. |
| Claims | `GET/POST /v1/claims`, `GET/PATCH /v1/claims/:claimId`, assignments, transitions | Lista cursor con parties, escrituras con idempotencia, ETag, license gate, workflow y auditoría |
| Tareas | `GET/POST /v1/tasks`, `GET/PATCH /v1/tasks/:taskId` | Listado filtrado por claim/status/assignee/texto con cursor y scope Admin/creador/asignado; lectura individual con ETag y mismo scope; crear y editar título, asignación, vencimiento, prioridad y estados permitidos; idempotencia y auditoría. Completion permanece bloqueado hasta implementar checklist/precondiciones. |
| Documentos | `GET/POST /v1/claims/:claimId/documents`, `GET /v1/claims/:claimId/documents/:documentId` | Lista con filtro/cursor y lee metadata dentro del scope de claim; crea metadata `not_uploaded/metadata_only/internal`; ETag por versión/revisión de visibilidad; sin bytes, URL ni publicación. Accounting queda sin permiso de lectura conforme a la matriz. |
| Actividad | `GET /v1/activity`, `GET /v1/claims/:claimId/activity` | Timeline de claim con cursor y scope Admin/asignado/creador; combina eventos de claim, tareas y documentos enlazados. Admin tiene lectura global de resúmenes tenant-wide. Ambos solo devuelven tipo/objeto/resultado/hora, sin payload de cambios ni actor. Accounting no puede leer claims ni actividad. |

## Brechas bloqueantes conocidas

- No hay auth real: `X-OCS-Demo-Actor` solo resuelve actores sintéticos prefijados en local. No exponer la API.
- Las escrituras POST/PATCH del slice que requieren clave guardan hash y snapshot de respuesta por agencia/actor/operación/key dentro de la misma transacción. La repetición idéntica reproduce la respuesta; reutilizar la clave con otro payload da 409. La retención de 24 horas es provisional y no aprobada para producción; la limpieza expirada es oportunista al recibir otra escritura, no hay job ni política aprobada. Los snapshots podrían incluir PII si se usaran datos reales: limitar el spike a fixtures sintéticos y no exponerlo.
- El body de cliente usa `displayName` en vez de separar nombres del borrador; la forma de identidad/organización del cliente requiere decisión de producto.
- Crear claim requiere explícitamente `policyholderIds` y `region`, mientras el borrador permite omitir parties y region. Acordar invariantes y actualizar contrato/código juntos.
- Asignación usa `assigneeMembershipId` y el borrador usa `membershipId`.
- No hay DELETE de tasks ni DELETE de policies; tampoco historial de transición legible como timeline. Las transiciones de tareas siguen incompletas: `done` queda bloqueado mientras no existan checklists/precondiciones, y la matriz propuesta no autoriza reaperturas sin razón/capacidad separada. Properties/policies no tienen eliminación por una política de retención aprobada; el borrador de dominio pide proceso de baja, no borrado directo.
- No hay invitaciones, customer portal, publication endpoint, carga/descarga de archivos, escaneo, storage, OpenAPI formal validation, CORS, CI, observabilidad, backups ni staging.
- `DELETE /clients/:id` es soft delete lógico, sin restauración ni política aprobada de retención/erasure.

## Evidencia actual

Las pruebas de `server/test/api.test.js` demuestran únicamente las rutas/escenarios implementados contra fixtures sintéticos locales, incluyendo replay concurrente, rechazo de clave reutilizada con payload distinto, una sola auditoría por replay, rechazo de clave ausente, edición de tarea con `application/merge-patch+json`, ETag, lectura individual, transición permitida, filtros/paginación por cursor de tareas/properties/policies/documentos y timeline de claim, archivado/reactivación versionados, constraint de fechas y denegación fuera del scope de claim/tarea/documento. También comprueban que policyNumber no sale en create/read/update ni en valores de auditoría, que el detalle de documentos nunca contiene bytes/URL, que timelines no contienen `changes`/`actorId`, y que Accounting no puede leer claims o actividad global mientras el Admin recibe solo metadatos de auditoría. Respuestas de documentos y actividad se validan contra sus schemas OpenAPI con Ajv; la prueba además parsea el YAML y verifica IDs únicos. Esto cubre esos esquemas, no equivale a validar formalmente todo OpenAPI ni a seguridad de identidad real/contrato de producción.

## Próximo trabajo de contrato

1. Acordar definición y ciclo de vida de cliente/policyholder y estados de baja.
2. Aprobar scope, expiración, minimización/redacción de respuestas y job de limpieza de idempotencia antes de usar datos reales o prometer retry en producción.
3. Extender la validación contractual de respuestas a todas las operaciones; por ahora los schemas de documentos y actividad se prueban directamente contra respuestas reales del runtime local.
4. Completar rutas de core que decida Gate 1 y cubrir cada operación negativa/positiva.

La paginación actual usa cursores base64url opacos en forma, pero **no firmados**; deben considerarse entrada no confiable y solo sirven para posición/order, nunca autorización. Las listas por timestamp conservan precisión de microsegundos de PostgreSQL en el cursor para evitar saltos entre páginas; cursor malformed devuelve 400. Paginación y `application/problem+json` tienen pruebas de integración local. La fuente del API sigue duplicada entre OpenAPI y Fastify; esto es deuda de contrato conocida, no se afirma compatibilidad total.
