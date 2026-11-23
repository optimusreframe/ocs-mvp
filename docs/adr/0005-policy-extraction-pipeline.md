# ADR-0005: Pipeline de extracción de pólizas

- **Estado:** propuesta técnica local · requiere Gate 2 para proveedor, región, retención y presupuesto.
- **Fecha:** 2026-10-25
- **Alcance:** preparación del flujo de “Upload Policy” de Fase 4; no habilita conexión con un proveedor.

## Contexto

El flujo actual permite subir el PDF sintético a almacenamiento privado, mantenerlo en cuarentena hasta que el escáner lo marque limpio, y crear/revisar/aplicar borradores de campos. La pantalla indica que la extracción se completa manualmente y que OCR/IA está desactivado. El endpoint actual de creación recibe `candidates` desde el cliente: es un editor manual de candidatos y no debe presentarse como una llamada de IA.

Para cumplir el requisito de extracción automática sin saltarse los controles documentales, la ejecución futura debe ocurrir en servidor después del escaneo y producir un borrador explicable, nunca modificar el perfil del cliente o el claim directamente.

## Propuesta

1. Mantener separado el alta manual de candidatos del trabajo automático de extracción; cada borrador debe registrar su origen.
2. Ejecutar la extracción mediante un job tenant-scoped, idempotente y reintentable. La solicitud solo se acepta para documento `policy_source` interno, disponible, `scan_status=clean`, con hash verificado y permisos vigentes.
3. El worker vuelve a comprobar agencia, cliente, visibilidad, estado y hash antes de leer los bytes privados. Si algo cambió, cancela el job sin crear un borrador.
4. El adaptador recibe los bytes verificados y el MIME requerido; no recibe client/claim IDs, contacto, mortgage metadata ni otros registros de OCS. El adaptador activo, región, retención y credenciales quedan configurados solo en servidor tras Gate 2.
5. Validar la respuesta con el catálogo allowlist existente. Cada candidato conserva confianza y página fuente. Rechazar campos desconocidos, valores fuera de catálogo y respuestas sin evidencia válida.
6. Guardar candidatos y atribución de engine/model/version en un borrador; registrar en auditoría solo origen, identificadores técnicos aprobados y nombres de campos, nunca valores, texto completo, bytes, prompt ni PII.
7. Requerir revisión humana independiente. Aplicar únicamente los campos seleccionados y aprobados usando versiones vigentes; nunca guardar automáticamente datos extraídos.
8. Sin proveedor o política habilitados, la operación permanece no disponible; no simular éxito ni tratar candidatos manuales como resultado de IA.

## Frontera de adaptador implementada localmente

`server/documents/policy-extraction-provider.js` implementa la frontera sin cargar SDK ni seleccionar un proveedor: el valor predeterminado es `none`; el adaptador, si se inyecta solo desde código de servidor, recibe únicamente los bytes verificados, el MIME permitido y una señal de cancelación. El wrapper verifica tipo/estado/visibilidad/escaneo/hash/tamaño antes de invocarlo, limita tiempo de espera y valida la respuesta con el catálogo de candidatos existente. No recibe IDs de tenant/cliente/claim ni metadatos hipotecarios y no crea drafts ni escribe datos. Este módulo aún no está conectado a un job worker o a una ruta; es una frontera de dominio probada para el siguiente slice.

La migración 088 y el dominio ya permiten que un borrador exprese `source_method='automated'`; el endpoint público sigue rechazando ese campo. Esto prepara la procedencia para un futuro worker sin habilitarlo, sin cambiar el comportamiento de entrada manual y sin afirmar que exista extracción automática. El origen forma parte de la auditoría minimizada y el contrato API/OpenAPI.

La migración 089 agrega `source_provider`, `source_model` y `source_engine_version`. La base requiere una terna completa y allowlisted para `automated`, y prohíbe esos valores para `manual_entry`. El dominio y la proyección de borrador conservan la atribución; la auditoría puede registrar proveedor/modelo/versión, pero nunca contenido, prompt o candidatos. No se admite `none` como engine automático y no se instala ningún SDK.

## Contrato de ciclo de vida del job

El modelo de dominio local en `packages/ocs-domain/src/policy-extraction-jobs.js` define los estados `queued → processing → succeeded|failed`, con `queued → cancelled` solo antes de tomar el lease. `processing` requiere lease vigente y token coincidente; cada intento incrementa el contador y los errores transitorios usan backoff exponencial acotado. Los códigos de error son una lista cerrada y no almacenan mensajes del proveedor. Al completar, el resultado debe conservar el SHA-256 de la fuente y una atribución allowlisted de proveedor/modelo/versión; la transacción futura deberá crear el borrador automatizado y cerrar el job atómicamente. Las auditorías contienen solo transición, número de intento, código seguro y metadatos técnicos mínimos.

La migración 090 persiste el intent como `policy_extraction_jobs`, con referencias compuestas por agencia, hashes de idempotencia/request, fuente por SHA-256, estado, lease, intento, draft vinculado y códigos de fallo cerrados. RLS está habilitado y forzado; `ocs_app` puede leer e insertar, pero no actualizar ni borrar. La prueba API verifica aislamiento tenant, permisos de tabla y estados inválidos en una base scratch.

La API de jobs ahora permite encolar, consultar y cancelar. El encolado sigue apagado por defecto y devuelve 503 sin mutación; solo se habilitó en pruebas aisladas. La migración 091 incorpora `app_cancel_policy_extraction_job`, función `SECURITY DEFINER` cuyo propietario sin login tiene permisos acotados para transicionar únicamente `queued` a `cancelled`; `ocs_app` no puede cambiar columnas de job directamente. La idempotencia del encolado está ligada a agencia, solicitante y digest de clave/request. La tabla no contiene candidatos, bytes ni mensajes de proveedor.

La migración 092 agrega `lease_actor_id` con una constraint que exige actor de servicio durante `processing` y lo limpia en otros estados. La migración 093 añade el rol `ocs_policy_worker` y una tabla privada tenant-scoped que vincula el rol de base de datos a un actor técnico activo o revocado. `app_lease_policy_extraction_job` solo acepta esa identidad, reclama de forma atómica con `SKIP LOCKED`, vuelve a validar fuente limpia/hash/visibilidad/capacidades, rota el token al recuperar un lease y limita intentos; agotarlos produce `worker_interrupted`. El rol worker no puede leer directamente documentos ni jobs y la auditoría separa la solicitud humana de los eventos técnicos. La prueba API scratch acredita identidad, exclusión de doble lease, revalidación, recuperación, límite de intentos y revocación. Sigue sin existir lector privado de bytes, proceso worker ni transición terminal de éxito enlazada atómicamente al borrador; la cola permanece apagada en runtime normal.

La migración 094 agrega `app_read_leased_policy_extraction_source`, que vuelve a exigir la identidad técnica y revalida el lease/token, agencia activa, actor solicitante y permisos actuales, vínculo de cliente/claim, mortgage visibility, y que el documento siga limpio, interno, disponible y coincida con el hash/tipo/MIME/tamaño esperado. La función solo devuelve metadatos internos; bloquea job/documento durante la lectura. `server/documents/policy-extraction-source.js` consume el gate en una transacción, lee desde almacenamiento privado y devuelve bytes solo tras validar tamaño y SHA-256, con rutas sin symlink y permisos privados. API scratch prueba la lectura válida y el rechazo de token obsoleto. El owner SECURITY DEFINER tiene `UPDATE(updated_at)` acotado solo para poder tomar locks; el rol worker no tiene SELECT/UPDATE directo. Sigue sin existir un proceso worker operativo, invocación de extractor, retry runner ni transición terminal de éxito atómica con draft; el provider default es `none` y la cola sigue deshabilitada en el runtime normal.

La migración 095 añade `app_finish_policy_extraction_job`: bajo el actor técnico y un lease/token vigente bloquea el job, vuelve a invocar el gate de fuente en éxito, inserta un borrador automatizado `pending_review`, registra provenance y transiciona el job a `succeeded` atómicamente. Los fallos usan un conjunto cerrado; los transitorios vuelven a `queued` con backoff acotado hasta el límite de intentos. `server/documents/policy-extraction-transition.js` valida candidatos contra el catálogo de dominio antes de invocar el cambio DB. La prueba API aislada confirma el borrador y job exitosos, rechazo de doble terminación, reintento temporal y ausencia de valores candidatos en auditoría. No hay proceso que consuma estos contratos; el worker/provider continúan apagados y no se realizan llamadas a modelos.

`server/documents/policy-extraction-worker-core.js` compone lease, lectura privada, adaptador validado y transición atómica en `processOne`; `run` dispone de polling acotado y `AbortSignal`. El recorrido API aislado usa un adaptador inyectado sintético que recibe solo bytes, MIME y señal abortable, y demuestra borrador `pending_review`. Con `provider=none`, el core retorna `disabled` sin conectar a la base. No existe aún entrypoint operativo, provisión de una identidad login exclusiva ni ejecución/supervisión del bucle; no se llama a un proveedor y el runtime normal sigue apagado.

`server/documents/policy-extraction-worker.js` agrega un entrypoint local que exige runtime de desarrollo, URL loopback exacta del login `ocs_policy_worker_local` y raíz privada fuera del workspace; SIGINT/SIGTERM alimentan el `AbortSignal` del bucle. El CLI usa exclusivamente el provider default `none`, por lo que termina antes de abrir el pool. `server/db/configure-local-policy-worker-role.js` y `policy-worker-role.js` permiten provisionar de forma explícita una identidad local de privilegio mínimo y mapping tenant/actor, en una transacción, con secreto solo desde el entorno. No se ejecutó el provisioning ni se inició worker; sigue pendiente validar permisos efectivos de login en una base QA desechable y hacer prueba de apagado del proceso.

La cola no procesa trabajos todavía: no existe worker, lease operativo ni transición de éxito/fallo enlazada atómicamente al draft; tampoco se definió política de retención. El límite futuro de cinco intentos y 15 s de backoff inicial son defaults técnicos provisionales, no una decisión operativa o presupuestaria; deberán configurarse/revisarse al cerrar Gate 2. El proveedor `none` sigue siendo el default y no puede reclamar jobs.

## Alternativas consideradas

- **Llamar al proveedor dentro del request y la transacción DB:** rechazada; mantiene locks/conexiones durante latencia externa y vuelve ambiguo el reintento/costo.
- **Aceptar candidatos del navegador como resultado de extracción:** rechazado para la ruta automática; el cliente no es fuente confiable del resultado del modelo.
- **Procesar una política antes de escaneo limpio:** rechazado; expone contenido no confiable a extracción y viola el límite de cuarentena.
- **Sustituir la extracción por un parser de la fixture demo:** rechazado como solución de producto; no representa lectura general de pólizas ni debe aparecer como IA.

## Decisiones aún requeridas

- Proveedor/modelos permitidos y región de procesamiento.
- Retención, uso para entrenamiento, tratamiento de datos y contratos aplicables.
- Presupuesto por agencia, límites, alertas, logging, timeout, reintentos y kill switch.
- Métricas de calidad y umbral/confianza por campo; aceptación de revisión humana.

## Consecuencias y validación antes de habilitar

- El MVP local sigue mostrando extracción manual y la etiqueta “OCR/IA desactivado”.
- Antes de habilitar cualquier adaptador deben existir pruebas de escaneo limpio/pendiente/malicioso, cambio de hash, cambio de permisos, timeout/cancelación/reintento idempotente, aislamiento tenant, minimización de auditoría y revisión/aplicación independiente.
- No se descarga modelo, firma ni SDK ni se conecta una cuenta hasta resolver las decisiones de Gate 2 y la aprobación correspondiente.
