# Estado del contrato API frente al spike local

El OpenAPI en [`ocs-core-api-draft.yaml`](./ocs-core-api-draft.yaml) sigue siendo propuesta para revisar el producto. La API bajo `server/` es un spike de loopback, no debe tratarse como compatible ni como staging.

## Implementado y cubierto por pruebas

| Área | Rutas actuales | Evidencia |
|---|---|---|
| Salud local | `GET /healthz` | Responde modo local y declara que no hay servicios externos |
| Agencia | `GET /v1/agency` | Query bajo contexto RLS |
| Clientes | `GET/POST /v1/clients`, `GET/PATCH/DELETE /v1/clients/:clientId` | Lista cursor; create/read/edit/soft-delete; ETag; auditoría; Problem Details; aislamiento |
| Base de claim | `POST /v1/properties`, `POST /v1/policies` | Validación de relaciones dentro del tenant |
| Claims | `GET/POST /v1/claims`, `GET/PATCH /v1/claims/:claimId`, assignments, transitions | Lista cursor con parties, creación atómica, ETag, license gate, workflow y auditoría |
| Tareas | `POST /v1/tasks` | Creación vinculada a claim/membership |
| Documentos | `POST /v1/claims/:claimId/documents` | Registra metadata `not_uploaded/metadata_only/internal`; sin bytes ni publicación |
| Actividad | `GET /v1/activity` | Lista cursor dentro del tenant |

## Brechas bloqueantes conocidas

- No hay auth real: `X-OCS-Demo-Actor` solo resuelve actores sintéticos prefijados en local. No exponer la API.
- El contrato requiere `Idempotency-Key` para varias escrituras. El spike aún no persiste/reproduce idempotencia; no asumir que una escritura se puede reintentar tras timeout.
- El body de cliente usa `displayName` en vez de separar nombres del borrador; la forma de identidad/organización del cliente requiere decisión de producto.
- Crear claim requiere explícitamente `policyholderIds` y `region`, mientras el borrador permite omitir parties y region. Acordar invariantes y actualizar contrato/código juntos.
- Asignación usa `assigneeMembershipId` y el borrador usa `membershipId`.
- No hay listing/update/delete para properties, policies o tasks; tampoco historial de transición legible como timeline.
- No hay invitaciones, customer portal, publication endpoint, carga/descarga de archivos, escaneo, storage, OpenAPI formal validation, CORS, CI, observabilidad, backups ni staging.
- `DELETE /clients/:id` es soft delete lógico, sin restauración ni política aprobada de retención/erasure.

## Evidencia actual

Las pruebas de `server/test/api.test.js` demuestran únicamente las rutas/escenarios implementados contra fixtures sintéticos locales. `npm run test:api` no valida seguridad de una identidad real ni contrato de producción.

## Próximo trabajo de contrato

1. Acordar definición y ciclo de vida de cliente/policyholder y estados de baja.
2. Diseñar registro transaccional de idempotencia (scope, hash, replay, expiración y protección de datos) antes de prometer retry seguro.
3. Llevar schemas de runtime y OpenAPI a una fuente compartida o agregar contract tests que validen ejemplos y códigos.
4. Completar rutas de core que decida Gate 1 y cubrir cada operación negativa/positiva.

La paginación actual usa cursores base64url opacos en forma, pero **no firmados**; deben considerarse entrada no confiable y solo sirven para posición/order, nunca autorización. Paginación y `application/problem+json` tienen pruebas de integración local. La fuente del API sigue duplicada entre OpenAPI y Fastify; esto es deuda de contrato conocida, no se afirma compatibilidad total.
