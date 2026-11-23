# OCS · acceptance pack del primer vertical slice

**Suplemento T1328 · AC-13 · 2026-11-07:** el flujo ClamAV/worker/PostgreSQL de T1327 comprueba la forma de los eventos emitidos: `document.scan_rejected` lleva actor scanner, resultado `success` de la operación de scan y exactamente `{attempt,reason,version}`; `document.scan_clean` lleva actor scanner y exactamente `{attempt,version}`. La prueba verifica que filename, storage path, digest, marker y bytes no se copian a esos eventos. Es evidencia local de minimización, no observabilidad/retención/staging; AC-13 sigue parcial.

**Suplemento T1327 · ciclo real del scanner para AC-12/18 · 2026-11-07:** la prueba `local ClamAV policy source scan keeps marked bytes quarantined and enables extraction only after a clean worker transition` sube bytes sintéticos por API, ejecuta ClamAV 1.5.4 desde el scanner inyectado del worker y confirma la transición PostgreSQL: firma sintética → `quarantined/rejected` y extracción bloqueada; fixture benigno → solo tras completar el worker `available_internal/clean` y extracción encolada. API focal **82/82**, suite API desechable **1005 total · 1003 PASS · 0 FAIL · 2 SKIPPED**. La `.ndb` es test-only; esto no satisface firma oficial, operación o staging.

**Suplemento T1326 · AC-12 · 2026-11-07:** `npm run test:scanner` incluye ahora un smoke opcional con ClamAV 1.5.4 local y una regla de firma `.ndb` sintética temporal: detecta bytes marcados en quarantine, acepta el fixture limpio, deniega la base sintética sin opt-in y falla cerrado sin política de frescura. `npm run test:scanner` **65/65 PASS**, smoke focal **1/1 PASS**, crosswalk **19/19 PASS**. Esto comprueba el binario real con datos de prueba solamente; AC-12 sigue parcial, el subcriterio de firmas oficiales sigue `not_verified` y el ejercicio operacional/staging no fue autorizado ni ejecutado. No se descargó ni actualizó ninguna base de firmas.

**Evidencia local vigente T1267 · 2026-11-06:** `npm run verify:local` exit **0**; dominio **203/203**, UI **1321/1321**, API **998 total · 996 PASS / 0 FAIL / 2 SKIPPED**, Control Plane PostgreSQL, backup/restore y build/guards (**190 módulos**) PASS. El crosswalk ejecutado mantiene su reconciliación T1245 (**19/19**: 12 local covered, 7 partial, 1 not verified; 19 staging-only); la wave T1267 conecta Customer 360 al intake contextual de claim y no cambia los estados formales de aceptación. Readiness **0 PASS / 36 BLOCKED / 7 NOT VERIFIED**, `externalConnectionsAttempted:false`. QA visual no verificada por indisponibilidad del bridge de la pestaña; sin conexiones/egress/deploy ni cambios a Pages.

**Validación integral vigente T1202 · 2026-11-06:** `npm run verify:local` terminó exit **0**; API **994 total · 992 PASS / 0 FAIL / 2 SKIPPED**, UI **1232/1232**, Control Plane PostgreSQL PASS, backup/restore PASS (**330 migraciones, 121 tablas, 417 filas sintéticas, 3 objetos privados**) y build/guards **173 módulos**. El crosswalk reconcilia **19/19 criterios: 12 local_covered, 7 partial, 1 not_verified (firmas oficiales ClamAV) y 19 staging_only**. D13/Mortgage y topología dedicada por agencia permanecen aprobadas; readiness **0 PASS / 36 BLOCKED / 7 NOT VERIFIED**, `externalConnectionsAttempted:false`. T1202 prueba API→cliente tras pérdida del acuse y confirma que replay no duplica claim, draft Welcome ni auditoría; el estado de aceptación no cambia. QA visual no ejecutada.
**Contrato asociado:** [`../contracts/ocs-core-api-draft.yaml`](../contracts/ocs-core-api-draft.yaml).
**Fixtures:** `agency-A`, `agency-B`, `admin-A`, `adjuster-A`, `assistant-A`, `accounting-A`, `customer-A`, `customer-B`, `mitigation-A`, `superadmin`, cada cual con IDs reservados de fixture. Ningún dato de persona real.

## Evidencia histórica · Revalidación local T829 · 4 nov 2026

- `npm run test:api`: **933 tests, 931 pass / 0 fail / 2 skip** sobre PostgreSQL 17 desechable, loopback y tmpfs. El runner crea y elimina su propia red/DB; no reutiliza contenedores o bases del proyecto.
- `npm run test:domain`: **169/169 PASS**.
- `npm run test:ui-contracts`: **1047/1047 PASS**. Son contratos automatizados de UI; no equivalen a una sesión visual en navegador.
- `npm run test:production-boundary`: **211/211 PASS**.
- `npm run test:backup-integrity`: **139/139 PASS**; smoke control plane: **18 grupos PASS** en PostgreSQL 17 desechable.
- `npm run build`: **141 módulos PASS**, con guards de locale, bundle y Markdown.
- Readiness sigue `ready=false`: **34 blocked + 7 not_verified**, cero passed. La registry de provider productiva está vacía.
- Smoke visual limitado en una sesión Chrome existente: navegación Dashboard móvil 390×844 y escritorio 1440×900; ruta persiste entre recarga y cambios de viewport, los siete grupos de sidebar se mantienen completos y no hay overflow horizontal. No equivale a E2E de todas las rutas.
- AC-01–AC-19 siguen abiertos para staging/producción; no se conectaron identidades/proveedores reales y no hubo aceptación independiente. El smoke actualiza evidencia local, no el estado de aceptación.

### Suplemento T837 · ciclo Upload Policy y cuarentena

- Contexto del frontend: Upload Policy, edición de metadata y archivar/restaurar capturan y vuelven a validar actor, rol, agencia, cliente, documento y generación de request; las claves idempotentes también quedan separadas por rol/agencia.
- UI contracts: **1051/1051 PASS**; API focal de policy intake, aislamiento y reintento idempotente: **79/79 PASS** sobre PostgreSQL 17 temporal descartable; build: **142 módulos PASS** con guardas de bundle/locale/publicación.
- Esto no prueba visualmente cada ruta ni la disponibilidad de un scanner externo. CUA/DevTools no se adjuntaron a la pestaña local en T836; T837 no afirma browser QA.
- AC-01–AC-19 permanecen con gates staging-only: 12 local covered, 7 partial, 2 not verified. Ninguna identidad, cuenta o integración real fue conectada.

### Suplemento T838 · refresco de Claims/Tasks/Dashboard tras cambios de relación

- Alta, edición, archivo, restauración y eliminación de propiedades/pólizas invalidan listas de claims, tareas y tarjetas del Dashboard, además de las tabs del Customer 360. Las respuestas antiguas quedan cercadas por tokens/versiones de solicitud.
- UI contracts: **1052/1052 PASS**; API focal de relación Claim/Portal/archivado: **78/78 PASS**; build: **142 módulos PASS**.
- No se ejecutó browser E2E en T838. La suite backend comprueba relaciones y visibilidad del Portal, no el recorrido visual de cada pantalla. Gates AC-01–AC-19 continúan staging-only.

### Suplemento T839 · scope de lectura para detalle del claim

- Claim 360 fija actor, rol, agencia/capacidades, cliente, claim, pestaña y generación al inicio de una lectura. Antes de guardar una respuesta vuelve a comprobar el scope y el permiso de lectura vigente; los datos también se validan contra el claim/property solicitado.
- UI contracts: **1053/1053 PASS**; scope helper y suites contractuales del expediente PASS; build **142 módulos PASS**. No hubo cambios backend ni API en esta wave.
- No se ejecutó browser E2E; el gate visual y staging sigue abierto. AC-01–AC-19 permanece staging-only.

### Suplemento T840 · descarga y publicación de documentos

- Las descargas del Claim 360 comprueban permiso, contexto de claim, revisión y estado interno/limpio/publicable tras la respuesta y tras leer los bytes, antes de crear la descarga local. Publicación/retirada vuelve a comprobar capability/context y usa la revisión de visibilidad actual.
- UI contracts: **1053/1053 PASS**; pruebas API focalizadas de descarga/publicación: **79/79 PASS**; build **142 módulos PASS**.
- Sin QA visual en navegador. No usar estas pruebas como evidencia de proveedor/storage real: los bytes del caso son fixtures sintéticos y gates staging siguen abiertos.

### Suplemento T841 · descarga del Portal ligada a la sesión actual

- La descarga del Portal fija token de vista, sesión Customer, claim, documento y versión. Comprueba el contexto tras `fetch` y tras consumir el `Blob`; revocación, logout, refresh o cambio de claim descartan los bytes antes de crear una descarga.
- UI contracts: **1055/1055 PASS**; contratos Portal focalizados **18/18 PASS**; API focal Portal/publicación/descargas con revocación concurrente: **78/78 PASS**.
- Build: **142 módulos PASS**. No se ejecutó browser E2E; gates staging/producción y servicios externos permanecen abiertos/desconectados.

## Crosswalk ejecutable · reconciliación local T1025 · 5 nov 2026

Comando local: `node tasks/acceptance/ac-crosswalk-t830.js`. Lee este pack, verifica que existan AC-01–AC-19 en orden, encuentra el test nombrado en su archivo de evidencia, comprueba estados permitidos y cuenta explícitamente la evidencia restante. El crosswalk actualizado confirma **19/19 criterios; 12 `local_covered`, 7 `partial`, 1 elemento `not_verified` y 19 gates `staging_only`**. El único `not_verified` es disponibilidad de firmas ClamAV oficiales (AC-12). D13/Mortgage fue aprobado por separado el 2026-11-04 y no queda pendiente; staging sigue pendiente para los 19 AC. No conecta servicios, no modifica el snapshot AC-13/T-24 ni transforma cobertura local en aceptación productiva.

### Suplemento T835 · referencias de evidencia refrescadas

- Crosswalk ejecutable: `node tasks/acceptance/ac-crosswalk-t830.js` ahora apunta AC-13 a la regresión de writers JavaScript y AC-19 a la prueba de selección/revalidación del canal. Resultado: 19/19; 12 `local_covered`, 7 `partial`, 2 `not_verified`, 19 `staging_only`.
- Journey API focalizado de claim válido, relación cruzada, versionado y 404 anti-enumeración: **82/82 PASS** en PostgreSQL 17 desechable loopback/tmpfs.
- Auditoría T835: **35/35 PASS**. Los tres writers JavaScript directos ahora se cotejan con las keys exactas y valores terminales permitidos en sus guards SQL, además de verificar inventario y allowlist JS.
- Dominio **169/169 PASS**; UI contracts **1047/1047 PASS**; build **141 módulos PASS**, guards de locale y bundle PASS. No son QA visual.
- T831–T833 agregan evidencia de auditoría, step-up del Portal y lifecycle de deployment; readiness productiva sigue 34 bloqueados + 7 no verificados. Sin navegador visual en T835: CUA y DevTools no pudieron adjuntarse a la única pestaña existente, que se dejó intacta.
- Documentos locales/ignorados. Ninguna integración, identidad o servicio real conectado.

### Suplemento T830 · AC-15 · privilegios de solo lectura de fuente

La regresión `accounting source mirror is immutable and reconciliation annotations are tenant-scoped and versioned` ya verificaba que el rol de aplicación no pudiera actualizar una fila fuente. Ahora también confirma con `has_table_privilege` que `ocs_app` solo tiene `SELECT` y carece de `INSERT`, `UPDATE` y `DELETE`; intenta cada sentencia de escritura y espera SQLSTATE `42501`, con rollback local entre intentos. La API completa T830 pasó **931/933, 0 fallos y 2 omisiones opcionales** en PostgreSQL desechable loopback/tmpfs; el test focal pasó junto con el journey Portal focalizado (**79/79** en total). El mirror y sus fixtures siguen sintéticos; no se leyó ni modificó Google Sheets. AC-15 queda `local_covered` para el límite DB del spike, pero la conexión autorizada read-only y el egress real siguen siendo `staging_only`.

## Core: pertenencia y autorización

### AC-01 · Cadena válida de claim

**Given** una membresía activa autorizada en Agency A y un cliente, propiedad, póliza y miembro existentes en A
**When** el actor crea un claim y lo asigna a un miembro activo permitido
**Then** OCS genera un ID estable, fase/status iniciales desde workflow publicado, devuelve ETag, guarda las relaciones y registra `claim.created` + `claim.assigned` en la misma unidad de trabajo.

### AC-02 · Relación cruzada no válida

**Given** propiedad en A y cliente o póliza en B (u otro tenant)
**When** un actor de A intenta crear el claim con esos IDs
**Then** se deniega sin crear claim, no se revela metadata del objeto B y se registra un evento minimizado de denegación.

### AC-03 · Tenant derivado del actor

**Given** actor autenticado de A
**When** el request intenta incluir o cambiar `agencyId` en body, query, header o campo patch
**Then** el campo se ignora solo si el contrato lo declara expresamente; de otro modo se rechaza. Ninguna operación muta B.

### AC-04 · Acceso de rol insuficiente

**Given** Assistant sin capacidad de publicar documentos
**When** solicita `PUT /claims/{claimId}/documents/{documentId}/publication`
**Then** recibe 403/404 según política anti-enumeración; el ETag, visibilidad y portal no cambian.

## Claims y concurrencia

### AC-05 · Transición permitida

**Given** Claim en stage publicado y sus precondiciones satisfechas
**When** actor con permiso solicita `transitionKey` permitido y `If-Match` vigente
**Then** cambia el estado/version, registra actor + from/to + motivo minimizado, y dashboard/timeline leen el estado persistido.

### AC-06 · Transición no permitida / precondición faltante

**Given** Claim sin documento obligatorio o transición no definida
**When** actor solicita avanzar
**Then** retorna 409/422 con razón accionable, sin cambios parciales ni eventos de éxito.

### AC-07 · Edición obsoleta

**Given** dos actores leyeron el mismo ETag
**When** ambos hacen cambios y la primera mutación ya avanzó la versión
**Then** la segunda recibe 412, conserva el estado vigente y puede recargar/reaplicar cambios conscientemente.

### AC-08 · Repetición idempotente

**Given** una llamada `POST` exitosa con `Idempotency-Key`
**When** se reintenta la misma operación y payload por timeout
**Then** retorna el mismo resultado lógico sin duplicar claim, tarea, asignación, publication ni audit success. Misma key con payload distinto da conflicto.

## Documento y portal

### AC-09 · Registro privado por defecto

**Given** un documento con clasificación internal
**When** se registra en el claim
**Then** su visibilidad efectiva queda internal, no aparece en rutas de portal, index público, email ni URL anónima.

### AC-10 · Publicación solo al policyholder vinculado

**Given** Customer A está explícitamente vinculado al claim y documento está clasificado como publicable
**When** usuario autorizado publica el documento para A
**Then** se registra actor, destinatario, versión, timestamp y acción; Customer A puede ver su proyección mínima tras autenticarse.

### AC-11 · Policyholder no vinculado / publicación revocada

**Given** Customer B no está vinculado o la publication fue revocada
**When** intenta enumerar, abrir, descargar o reusar URL/link viejo
**Then** la API no expone contenido/metadata y el enlace previo no concede acceso.

### AC-12 · Integridad de archivo (cuando upload/storage se implemente)

**Given** binario en quarantine, tipo/magic bytes no coincidente o resultado de scan pendiente
**When** se registra o solicita acceso
**Then** no se libera al portal ni se ofrece para descargar; hay estado de scan visible para staff y error/rehacer sin bypass.

## Datos, auditoría y operación

### AC-13 · Auditoría minimizada

**When** se crea/actualiza/asigna/transiciona/publica/deniega una acción sensible
**Then** el evento guarda tenant, actor, objeto, acción, resultado, timestamp y correlation ID; no incluye password/token, contenido completo, datos bancarios o binario.

### AC-14 · Error no filtra objeto inaccesible

**Given** un UUID inexistente y uno que existe en otro tenant
**When** el mismo actor solicita ambos
**Then** respuesta, tamaño y comportamiento observable no confirman existencia fuera de alcance; diagnósticos sensibles solo están en log restringido.

### AC-15 · Fuente contable inmutable

**Given** registro de mirror contable y usuario Accounting
**When** crea/edita anotación o asociación a claim
**Then** solo cambia entidad OCS local, conserva referencia al snapshot y versión de origen, y no existe llamada de escritura a la fuente externa.

### AC-16 · Entorno sin efecto externo

**Given** staging/test sin proveedor y sin destinatario allowlisted
**When** un actor intenta enviar email/SMS, firma, pago o notificación
**Then** operación queda como draft/intent bloqueado con motivo; no se invoca red externa ni hay secreto live disponible.

## Evidencia obligatoria en staging

- API contract tests sobre los endpoints involucrados; migration tests y tests transaccionales del camino válido y fallido.
- Pruebas negativas independientes para tenant, rol, objeto, campo, portal y acceso a archivos; revisar queries/export/jobs además del endpoint de detalle.
- E2E de adjuster y policyholder con sesiones separadas en navegador; tomar evidencia de respuesta y UI sin datos reales.
- Repetición concurrency/idempotency y revisión de eventos de auditoría con payload redactado.
- Registro de comando, commit, ambiente, versión, fixture, resultado, defectos, owner y limitación. Green check sin alcance descrito no cuenta.

## Límites actuales

### Evidencia local contrastada al 2 nov 2026 (wave T369)

La tabla que sigue conserva la última revisión individual documentada por AC; no la presento como crosswalk exhaustivo actualizado al T500. La suite API actual ofrece una regresión amplia, pero cada criterio permanece en su estado de aceptación descrito hasta una revisión de alcance, E2E/revisión independiente y los gates aplicables. T500 no cambió runtime ni datos; solo alineó el parámetro de filtro que ya aplicaba la API.

La suite API completa T367 fue **847 pass / 0 fail / 1 skip opcional ClamAV** sobre PostgreSQL loopback efímera; UI **862/862**, dominio **156/156**, build **118 módulos**. Las referencias siguientes indican evidencia automatizada local, no cierre de aceptación de staging. No se editó la definición de ningún AC para ajustar el resultado.

| Criterio | Evidencia local actual | Estado de aceptación |
|---|---|---|
| AC-01 | `server/test/api.test.js`: `a permitted demo actor can create a tenant-scoped claim and audit it atomically`; `customer, property, policy, mortgage, and claim form one relationship-safe journey`; T501/T502/T503/T504 comprueban fechas calendario imposibles en intake, captura manual y candidatos de Upload Policy; T518 confirma que job succeeded, `draftId`, lista y detalle del borrador coinciden bajo el scope de agencia/cliente/documento | Cubierto localmente con fixtures y recorrido worker/API/UI-contract; roles/scope exhaustivos, captura completa y staging E2E pendientes. T518 no prueba OCR, navegador ni aceptación de producción |
| AC-02 | `claim creation rejects cross-tenant client, property, policy, and policyholder links without partial writes` | Cubierto en DB aislada; revisión independiente/staging pendientes |
| AC-03 | `agency scope fields are rejected in body, query, and patch while tenant headers require a verified membership`; RLS/tenant probes | Evidencia local; identidad real y auditoría staging pendientes |
| AC-04 | `delegated document publication and client write capabilities are enforced at the API boundary`; matriz role/capability | Denegación/capability cubiertas localmente; política aprobada y UI/E2E pendientes |
| AC-05 | `workflow readiness requires an available clean document visible to the actor`: transición permitida con documento clean, stage/version persistidos, evento minimizado `claim.transitioned`, timeline y dashboard; además `claim updates use optimistic version checks and audit successful changes` | Camino API local cubierto con workflow y fixtures sintéticos; browser E2E, policy aprobada y staging pendientes |
| AC-06 | `workflow readiness requires an available clean document visible to the actor`: documento archivado, quarantine pendiente y scanner rechazado producen 422 sin alterar stage/status/version ni emitir evento de éxito; al quedar clean, la transición válida avanza | Camino API local de precondición y recovery cubierto; contrato de negocio aprobado, errores para cada transición configurada y staging pendientes |
| AC-07 | `claim updates use optimistic version checks and audit successful changes` y regresiones de ETag concurrente | Cubierto en API local; coordinación multiinstancia productiva no verificada |
| AC-08 | `a permitted demo actor can create a tenant-scoped claim and audit it atomically`: dos POST concurrentes con misma key/payload crean un claim y un welcome draft; key/payload cambiado devuelve 409; snapshot contiene solo `{id}`. `customer, property, policy, mortgage, and claim form one relationship-safe journey`: replay posterior a edición devuelve la proyección/versión actual. | Creación/replay/conflicto y efectos asociados cubiertos en API scratch; no implica exhaustividad para todos los POST ni comportamiento multiinstancia en producción |
| AC-09 | `document metadata remains internal and workflow requirements fail closed`; bundle/API document sinks | Privado por defecto cubierto localmente; index/email/URL públicos quedan sujetos a E2E/deployment review |
| AC-10 | T361 `portal claims require a verified adapter identity and return only linked claims plus explicitly published documents`; publicación idempotente/versionada | Cubierto con principal/archivo sintético; login real y navegador separados pendientes |
| AC-11 | T361 documentos de otro claim/policyholder y logout/revocación; `policyholder portal access and customer documents follow the versioned claim relationship` | Cubierto en escenarios API sintéticos; enlaces/caches de navegador y revisión independiente pendientes |
| AC-12 | Upload privado, quarantine, hash/tamaño, disponibilidad solo tras scan; `scanner.test.js` valida integridad, timeout, cancelación, symlinks, freshness y rechazo por default de firma sintética. Revalidado 2026-11-05: `npm run test:clamav-local` con ClamAV 1.5.4 detecta la firma NDB sintética, acepta el fixture benigno y falla cerrado sin DB (`officialSignaturesDownloaded:false`) | Parcial/not verified: el directorio local no contiene archivos oficiales `main/daily/bytecode` y falta `CLAMAV_DATABASE_PATH` + freshness policy. Firmas oficiales recientes y operación productiva no verificadas; no se descargaron firmas |
| AC-13 | `server/test/audit-changes.test.js`, guardas SQL/API, correlación y payloads minimizados en API tests | Suites locales cubren formas permitidas/prohibidas; observabilidad/retención y revisión independiente de producción pendientes |
| AC-14 | T362 `inaccessible client and claim IDs have the same observable 404 shape as unknown IDs`; T1038 agrega documentos y extracción; T1039 compara Welcome, documento y solicitudes de Portal tras quitar vínculo a claim; T1082 `contact challenge verification hides foreign challenges behind the same tenant-scoped 404 as unknown challenges`; T1194 Portal appointments compara tenant ajeno vs UUID desconocido en status, Problem Details y headers; T1195 Portal requests aplica el contrato completo a GET/POST y comprueba ausencia de efectos; T1196 Portal document download compara otro policyholder vs documento inexistente; T1197 Portal Welcome compara titular no vinculado vs claim desconocida; T1198 mortgage detail con visibilidad hidden compara existente vs desconocido | Parcial: evidencia local crece para las superficies enumeradas con tenants/sesiones sintéticos; igualdad temporal, rutas restantes, revisión independiente e infraestructura de staging pendientes |
| AC-15 | `accounting source mirror is immutable and reconciliation annotations are tenant-scoped and versioned` | Cubierto localmente; Sheets permanece sin leer/escribir y no hay sync productiva |
| AC-16 | `approval requests are persisted, tenant scoped, versioned, and never execute external effects`; `approving every external-action proposal type changes only its local approval record`; outbox API permits payload-free local simulation; egress inventory verifies Gmail/Vonage adapters no cableados a API/composición por defecto | Draft/aprobación/outbox local y sinks de egress limitados cubiertos; adapters reales solo bajo composición explícita, que sigue vacía; staging/provider review pendientes |
| AC-17 | Evidencia descrita abajo; regresión incluida en API completa | Localmente probado; no cierra Fase 1 ni revisión independiente |
| AC-18 | `mortgage-hidden roles cannot register, receive, or replay policy-source documents`; `mortgage-hidden roles cannot infer workflow readiness from a mortgage statement` | Decisión D13 aprobada por el usuario el 2026-11-04: con `mortgage_visibility=hidden`, solo Admin o roles con visibilidad Mortgage pueden registrar metadata o subir/recibir `policy_source`; `documents.write` por sí solo no alcanza. El test API local cubre metadata general, metadata claim-document, upload, content receive, targets, replay y no divulgación. Aceptación independiente y verificación de scanner en staging siguen pendientes |
| AC-19 | Login/step-up local por claim+ZIP o contacto+ZIP+apellido; límites/revocación y T361 descarga denegada tras logout. Evidencia suplementaria: `portal login throttles a normalized credential across distinct client addresses`; `portal step-up route throttles repeated anonymous verification attempts`; `portal login reveals only verified masked channels after the first factor and revalidates the choice`. | Parcial: claim/email/teléfono ocultan match sin canal verificado; OTP expirado produce 401, borra cookie y no crea sesión en los tres métodos. Respuestas estructurales equiparadas y resolución tenant-scoped de un query; reto/login throttles, replay, vínculo revocado, logs sin credenciales y pre-step-up/logout en lectura/descarga/creación cubiertos en API sintética (T447–T449). Focal local T1083: 84/84 PASS para elección de canal/OTP, cinco intentos incorrectos con bloqueo, throttle del primer factor por credencial normalizada entre instancias/IP y límite de step-up anónimo. Falta IdP/canales reales, abuso distribuido en despliegue real, criterio/aprobación para paridad temporal, QA visual/E2E en navegador y revisión independiente. El usuario aprobó que el cliente elija entre destinos enmascarados verificados; no habilita envío real. |

**Gate del vertical slice:** AC-01–AC-19 siguen abiertos para aceptación de staging/producción hasta que se apruebe el contrato/policies, se ejecute E2E browser con sesiones staff y policyholder, se complete la revisión independiente y se satisfagan los controles operativos. No se conectó infraestructura ni se usaron personas/documentos reales.

Este acceptance pack sigue siendo el criterio objetivo del primer slice; no todos sus casos están satisfechos ni se ha autorizado staging. El repositorio ya contiene un spike Fastify/PostgreSQL estrictamente de loopback y un test harness con bases aisladas de datos sintéticos. El estado concreto por área se mantiene en [estado de implementación consolidado](../../docs/checkpoints/2026-11-23/ESTADO.md).

**Registro histórico (corte 25 oct 2026; superado por la evidencia parcial T369 anterior):**

| Capacidad | Evidencia local disponible | Límite que impide declarar el criterio completo |
|---|---|---|
| API, esquema y datos | Rutas de agencia, clientes, propiedades, pólizas, claims, tareas, documentos, auditoría y portal; migraciones, RLS, pruebas de aislamiento selectivas. Suites actuales: API 214 aprobadas, 0 fallidas, 1 omitida (ClamAV opcional); contrato de rutas/entrada 22/22. | Slice parcial; el borrador OpenAPI no es contrato aprobado. No hay staging, CI/release productivo ni validación de todas las rutas y journeys de este pack. |
| Identidad y roles | Sesiones OIDC y capacidades probadas con identidades sintéticas; autorización y scopes tenant-scoped en rutas seleccionadas. | `X-OCS-Demo-Actor` y resolutores prefijados son solo para desarrollo/tests. No hay IdP configurado, MFA de producción, recuperación ni política de sesión aprobada. |
| Claim y perfil de cliente | CRUD local parcial con versiones/idempotencia, relationships, mortgage visibility y algunas tabs conectadas al API local. | No están demostrados de extremo a extremo todos los casos AC-01–AC-16, ni toda la cobertura de módulos/tabs. Los scopes fijos del spike no sustituyen las políticas configurables ratificadas por agencia. |
| Documentos y portal | Bytes privados locales, quarantine/scanner y publicaciones explícitas; lecturas y solicitudes de portal con fixtures/resolvers sintéticos. | No existe identidad externa real, cloud storage, recuperación/retención aprobada ni certificación independiente completa. ClamAV oficial se omite en la suite común cuando no está disponible. |
| Navegador y despliegue | Algunas verificaciones visuales históricas de flujos puntuales están registradas en el Live Program. El build actual pasa y aplica guardias del bundle. | Este corte no ejecutó QA visual; no existe staging ni evidencia de E2E completo con sesiones separadas de staff y policyholder. |
| Integraciones y efectos externos | Flujos locales/sintéticos diseñados para no enviar ni mutar fuentes externas. | No hay cuentas, credenciales, proveedores ni operación real autorizados; AC-15 y AC-16 necesitan sus escenarios completos en el entorno futuro antes de aprobar Gate 3. |

Este corte histórico reportaba build local aprobado y limitaciones de Git/CI/deploy. La guarda actual de Markdown y CI se volvió a comprobar en T368, pero no sustituye revisión completa de publicación o despliegue. La tabla histórica no representa el estado de pruebas al 2 nov; ver el crosswalk T369 arriba. Evidencia puntual o una suite verde no cierra el slice completo.

## Casos adicionales de autorización identificados en revisión estática

### AC-17 · Crear claim no amplía el scope del cliente

**Given** un Assistant con `claims.write` y scope `assigned_or_created`, y un cliente activo del mismo tenant que el actor no puede leer ni modificar porque no lo creó, no tiene un claim asignado/creado vinculado y no existe política `agency_wide`
**When** intenta `POST /v1/claims` con IDs válidos de ese cliente y sus relaciones
**Then** OCS deniega con respuesta anti-enumeración, no inserta claim ni relaciones, no crea evento de éxito y registra solo el mínimo evento de denegación permitido. El caso positivo con cliente visible permanece permitido.

**Evidencia actual:** corregido en `server/app.js`: la validación de relación de `POST /v1/claims` aplica `clientScopeSql` antes del `INSERT`. La regresión en `server/test/api.test.js` intenta usar un cliente/property/policy/policyholder sintético del mismo tenant pero fuera del scope del Assistant, espera 404 y confirma que el conteo de claims no cambia. Suite API más reciente: 134 pass / 0 fail / 1 skip opcional ClamAV sobre DB loopback efímera. No habilita cierre de Fase 1 ni sustituye la revisión independiente.

### AC-18 · `mortgage_visibility` y escritura de `policy_source`

**Given** un rol sin acceso mortgage y con capacidad `documents.write`, y una política de agencia con `mortgage_visibility=hidden`
**When** intenta registrar metadata, subir un archivo o asociar contenido a un `policy_source`
**Then** con `mortgage_visibility=hidden`, solo Admin o un rol que tenga visibilidad Mortgage puede registrar metadata o subir/recibir un documento `policy_source`; `documents.write` no basta. Las rutas de intake deben denegar antes de guardar metadata o bytes, no permitir inferencia/lectura indirecta de mortgage y mantener cualquier archivo autorizado en quarantine hasta scan limpio. Esta es la regla de producto aprobada por el usuario el 2026-11-04.

**Estado de decisión:** D13 aprobada; no volver a solicitarla a menos que el usuario proponga cambiar esta regla. La evidencia local cubre los endpoints/metadata/bytes sintéticos y falta verificación del scanner y aceptación de staging. No conectar servicios ni usar documentos reales sin autorización expresa.

### AC-19 · Acceso inicial al portal y step-up

**Given** un policyholder que inicia el portal con (a) claim number + ZIP code, o (b) email/teléfono + ZIP code + apellido
**When** la API resuelve la solicitud
**Then** ambas variantes consultan solo la relación activa dentro del tenant, no confirman existencia de claim/persona ante coincidencias o errores, y no revelan PII durante la verificación inicial.

**And** la sesión inicial solo presenta contenido de bajo riesgo aprobado; documentos, información sensible y acciones requieren verificación escalonada con un canal ya verificado, código de un solo uso, límites de intentos, expiración, replay protection y revocación. Después de validar el primer factor, el policyholder elige entre los canales verificados que OCS presenta enmascarados; el servidor revalida el canal elegido antes de crear el reto. La ruta con claim number + ZIP no se considera por sí sola autenticación suficiente para entregar documentos. El usuario aprobó esta selección por el cliente como comportamiento objetivo; el envío continúa simulado/local hasta aprobar proveedor y operación.

**Evidencia requerida antes de staging:** pruebas de paridad de respuestas (válido/inválido/no existe/otro tenant), abuso por intentos y rotación de IP, OTP expirado/reusado/revocado, denegación de documentos/acciones antes del step-up, vínculo de portal revocado y ausencia de PII en logs. La elección de canal por el policyholder está aprobada como comportamiento de producto; IdP, proveedor/canal real, consentimiento, política de retención y operación aún requieren sus propios gates.
