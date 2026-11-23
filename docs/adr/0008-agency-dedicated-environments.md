# ADR-0008: Entornos dedicados por agencia

- **Estado:** dirección de arquitectura aprobada por el usuario; diseño detallado y autorización de infraestructura pendientes.
- **Fecha:** 2026-11-04.
- **Aprobación:** el usuario eligió “Entorno dedicado por agencia” para el modelo multi-tenant productivo. Esto no autoriza cuentas, servicios, gasto, datos reales ni despliegue.
- **Revisores pendientes:** arquitectura, seguridad, operaciones y producto.
- **Relacionados:** ADR-0001 (frontera local/producción), ADR-0002 (aislamiento del spike), ADR-0006 (operación y soporte de plataforma).

## Contexto

OCS debe servir a múltiples agencias sin que una agencia pueda leer o afectar datos de otra. El baseline local usa PostgreSQL compartido con `agency_id`, contexto de tenant por transacción y RLS. Ese modelo valida controles en el spike, pero no es la topología productiva elegida por el usuario.

El usuario seleccionó un entorno dedicado por agencia. Aún no precisó si “entorno” incluye una cuenta/cloud project independiente, VPC/red, runtime/API, base de datos, object storage, llaves o todos esos componentes; no se debe inventar esa frontera física ni seleccionar proveedor.

## Decisión

La dirección para producción es desplegar cada tenant de agencia en un entorno aislado y dedicado a esa agencia. La especificación técnica debe detallar por componente qué recursos son exclusivos, cómo se aprovisionan, actualizan, recuperan y retiran, y cómo se opera el plano de control OCS sin mezclar datos de agencia.

El código local puede seguir probando el aislamiento lógico multi-agencia con RLS y fixtures sintéticos. Ese spike no se declarará equivalente a la arquitectura productiva dedicada. Las verificaciones `agency_id` y autorización siguen siendo defensa en profundidad dentro del entorno de cada agencia.

## Topología objetivo propuesta (requiere revisión antes de implementación)

La decisión del usuario confirma la separación por agencia. La siguiente descomposición es una propuesta técnica para volverla operable; no es una aprobación adicional de infraestructura:

| Plano/componente | Límite propuesto | Evidencia requerida antes del gate de infraestructura |
|---|---|---|
| Registro de control plane | Registro de agency ID, environment ID, versión compatible, estado operativo y ubicación aprobada; sin expedientes, documentos, PII ni secretos | threat model de control plane, permisos de operador, integridad, disponibilidad y recuperación |
| Interfaz y origen web | Origen/tenant binding verificado hacia el data plane correcto; configuración visual por agencia | prueba de que hostname, identidad, membership y agencia seleccionada no pueden intercambiar tenant |
| API/runtime | Runtime/compose y configuración independientes por agencia; no elegir todavía cloud, cluster, account o región | manifest inmutable, SBOM, identidad de runtime y pruebas de aislamiento/rollout |
| Base de datos | Base/cluster dedicado por agencia; mantener `agency_id`/RLS como defensa en profundidad cuando sea compatible | schema parity por tenant, least privilege, migración, failover y restauración aislada |
| Archivos y claves | Object storage, claves de cifrado y políticas de retención dedicadas por agencia | control de acceso, quarantine/scanning, key rotation, legal hold y purge/recovery |
| Workers y colas | Procesos, colas, identidades y leases dedicados por agencia: scanner, extracción, exports, portal delivery, schedule y backups | ausencia de payload cross-tenant, idempotencia, cancelación y blast-radius test |
| Logs, backup y soporte | Retención/backup per-tenant; acceso de soporte JIT con grant, reason, TTL, actor y auditoría | restore drill por tenant, redaction, audit chain y aprobación de soporte |

La ubicación del control plane de identidad, métricas agregadas, distribución de frontend estático y servicios globales queda abierta; una etiqueta “dedicado” no permite asumir que esos componentes pueden compartir recursos o datos.

### Límite técnico propuesto para un entorno dedicado

Para que “entorno dedicado por agencia” sea verificable y no una etiqueta, propongo que cada entorno registre bindings exclusivos para `database`, `objectStorage`, `encryptionKeys`, `workerQueue` y `backups`, además de un `runtimeId`, `publicOrigin` y `releaseId` fijados en un manifiesto versionado. Cada runtime API y worker debe tener identidad y lease por agencia; ningún worker puede inferir o enumerar el inventario de otra agencia. Las verificaciones lógicas de `agency_id`/RLS permanecen como defensa en profundidad.

La exclusividad física exacta queda pendiente de ratificación. Recomendación para el baseline de producción: cuenta/proyecto cloud y red aislados por agencia; compute/API, base de datos, storage, llaves, colas/workers, backups y logs de expedientes dentro de esa frontera. La distribución del bundle estático podría compartirse solo si es inmutable, no contiene secretos ni datos del tenant y el origen/manifest fija el destino correcto. Un control plane central podría conservar únicamente identificadores internos, manifests firmados, bindings opacos, generaciones, estados, leases, atestaciones minimizadas y eventos de ciclo de vida; no debe guardar datos de claims, documentos, contactos ni credenciales. Todo este párrafo es una propuesta técnica, no una aprobación de proveedor, de ubicación ni de recursos.

La propuesta se deriva del contrato local existente: `server/tenant-deployment-manifest.js` declara los cinco tipos de binding, `runtimeId`, `publicOrigin`, `releaseId`, recursos y runtimes de workers; `server/control-plane/tenant-deployment-repository.js` persiste los eventos, operaciones y transiciones. Estos contratos validan identidad declarada y firmas del control plane local; **no prueban** que los IDs correspondan a recursos físicos exclusivos.

### Ciclo de vida operativo propuesto

El estado persistido localmente usa `draft → provisioning → provisioned → active`, con ramas `failed`, `draining`, `suspended` y terminal `decommissioned`. La propuesta operativa es mantener esa máquina: solo promover a `provisioned` con atestación firmada ligada a la siguiente generación; activar con lease/manifest vigentes; promover un reemplazo y drenar el runtime anterior bajo una operación coordinada; y exigir evaluación de cierre, recuperación de datos autorizada, revocación de secretos/identidades y evidencia de eliminación antes de retirar infraestructura. `decommissioned` no debe equivaler por sí mismo a que backups o retenciones legales se hayan borrado.

La implementación y smoke local cubren las transiciones, concurrencia y replay con PostgreSQL desechable y claves sintéticas. Owners humanos, autoridad de atestación/custodia, reloj confiable, política de frescura, infraestructura dedicada, ensayo de restore y evidencia de borrado continúan pendientes.

## Mapa inicial de release readiness

El preflight local `npm run check:release-readiness` revalidado el **2026-11-05** devolvió `status=blocked`, `ready=false`, `externalConnectionsAttempted=false`: **36 checks bloqueados y 7 no verificados**. Los 36 comprenden configuración/control plane, workers/mantenimiento y políticas de lease; los siete restantes requieren evidencia de schema parity, IdP, custodia de secretos, almacenamiento privado, restore, operaciones y autorización humana de release. Incluye el worker de automatizaciones, procesos de retención, expiración de desafíos de contacto y reconciliación de sesiones de restore, que no tienen configuración productiva registrada. El preflight no abrió conexiones. Bajo la topología aprobada, cada configuración/schema/worker/backup debe verificarse por entorno de agencia; una señal global agregada no sustituye la prueba individual.

### Inventario derivado de entrypoints actuales

| Proceso | Evidencia local en el repo | Dirección productiva por agencia | Estado observado |
|---|---|---|---|
| Scanner de documentos | `start:scanner-worker-production`, registro estático del scanner | Proceso y storage access dedicados; sin cruzar blobs/colas | Selector productivo existe, pero el registry está vacío |
| Extracción de póliza | `start:policy-extraction-worker-production` y preflight | Worker/cola, límites de modelo y claves aislados por tenant | Selector productivo existe, registry vacío; proveedor y costos no aprobados |
| Export de claims | `start:claim-export-worker-production` | Worker/cola y archivos temporales de la agencia | Selector productivo existe, registry vacío |
| Entrega del Portal | `start:portal-delivery-worker-production` | Outbox, cifrado y credenciales de entrega por tenant | Selector productivo existe, registry vacío |
| Backup | `start:backup-worker-production` | Catálogo, llaves, artifacts, restore y operador por agencia | Contrato/preflight productivo; registry vacío y restore real no verificado |
| Automatizaciones programadas | `dev:automation-schedule-worker`; el runtime rechaza producción | Scheduler, leases y borradores scoped a la agencia, con autorización humana | Solo local; readiness bloqueado |
| Retención | `qaRetentionWorkerSpecs()` registra idempotencia, rate limits, jobs de extracción, transacciones OIDC y exports | Retención/lease por agencia; frecuencia y legal basis configurados en tenant | Cinco procesos habilitados solo para QA local; readiness bloqueado |
| Expiración de challenges de contacto | `server/db/expire-contact-challenges.js`; loop requiere `OCS_RUNTIME=local-development` y visita agencias locales | Worker dedicado que procese únicamente su agencia | Solo local; readiness bloqueado |
| Reconciliación de storage | `storage:reconcile` ejecuta CLI local dry-run/apply con guard de retención | Adaptador privado y reconciliación con inventario/holds de una agencia | Herramienta local; adapter privado y operación productiva no verificados |

La lista no es una autorización para habilitar destructores ni servicios. Al diseñar la composición productiva, cada fila debe recibir owner, identidad de mínimo privilegio, límite de tenant, política de reintento/idempotencia, shutdown, métricas sin payloads y prueba de recuperación. Para storage reconciliation, el modo apply exige política de retención y compare-and-delete/version fencing; no se debe portar como job global entre agencias.

## Alternativas consideradas

### Runtime y base compartidos entre agencias

- Ventaja: menos recursos y administración central más simple.
- Desventaja: amplía el radio de impacto de errores de aislamiento; fue elegida para probar el spike, no es la dirección de despliegue productiva aprobada.

### Entorno dedicado por agencia

- Ventaja buscada: reducir mezcla de datos y radio de impacto entre tenants; facilita establecer una frontera de datos y operación por agencia.
- Costes y compromisos: más infraestructura, despliegues, upgrades, monitoreo, backup/restore y soporte por tenant; hace falta automatización de fleet/control-plane.
- Seleccionada como dirección por decisión del usuario; la implementación y factibilidad siguen sin verificar.

## Consecuencias y trabajo pendiente

- Diseñar el control plane de OCS, bootstrap, inventario por agencia, upgrades, rollback y offboarding.
- Definir límites dedicados de compute, DB, red, object storage, llaves/secrets, observabilidad y backup; evitar inferir un cloud o proveedor.
- Revisar si la política de identidad común puede permanecer en un control plane y qué metadatos globales guarda; no almacenar datos de claim del tenant allí sin decisión separada.
- Describir conectividad del staff a tenants, selección de agencia, sesiones, soporte temporal JIT y auditoría.
- Medir costo por agencia con rangos antes de cualquier gate de compra o despliegue.
- Añadir pruebas de aislamiento de despliegue, restore y failover por agencia; las pruebas RLS locales no cierran estos gates.
- Actualizar ADR-0002 para que siga describiendo el aislamiento del spike y deje explícito que no decide la topología productiva.

## Gate de implementación

Antes de crear infraestructura: aprobar un diseño técnico de componentes, modelo de operación y costo; aprobar región/jurisdicción, identidad, custodia de secretos, seguridad, backup/restore y soporte. Ninguna decisión de este ADR crea recursos o conecta cuentas.
