# OCS · trazabilidad de criterios de aceptación

### Suplemento de evidencia T1776 · AC-14 · 10 nov 2026

- El diagnóstico intercalado AC-14 ahora cubre `GET /v1/claims/:claimId/signature-assignees` con un claim ajeno y un claim inexistente bajo el mismo actor, 80 pares.
- En el pipeline integrado: mediana **7.176 ms** foreign / **7.299 ms** unknown; delta pareado **−0.008 ms**, MAD **1.142 ms**. La corrida focal tuvo otras medianas; ambas son locales, sintéticas y sin umbral, por lo que no demuestran indistinguibilidad ni seguridad temporal de producción.
- `npm run verify:local` llegó al empaquetado offline: API **1,067 total · 1,065 PASS / 0 FAIL / 2 SKIPPED**, inventario **206/206**, crosswalk **19/19**, backup/restore, Control Plane y build/release boundary PASS. AC-14 continúa parcial; no se eleva criterio por esta medición.

### Suplemento de evidencia T1775 · AC-14 · 10 nov 2026

- `GET /v1/claims/:claimId/signature-assignees`, `GET /v1/signature-packets/:packetId` y `POST /v1/approvals/:approvalId/apply-signature-packet` ahora comparan objetos de otro tenant con IDs desconocidos. El último caso conserva aprobación/version del tenant dueño y no crea replay idempotente al ser denegado.
- Pruebas focales de firma **2/2 PASS**. `npm run verify:local`: **exit 0**, API **1,067 total · 1,065 PASS / 0 FAIL / 2 SKIPPED**, backup/restore PASS, crosswalk **19/19**, inventario **206/206** con vínculo directo método/ruta, build y release offline PASS.
- Fixtures sintéticos solamente. Los paquetes preparados siguen marcados `legalEffect=false` y `externalServices=false`; no se ejecuta firma legal ni proveedor. AC-14 sigue parcial por timing, revisión independiente y staging; no se declara aislamiento productivo.

### Suplemento de evidencia T1774 · AC-14 · 10 nov 2026

- La ruta local `POST /v1/agency/integration-connections/:connectionId/demo-events` compara una conexión sintética de otra agencia con un ID desconocido. Status, headers de seguridad, Problem Details y tamaño de cuerpo coinciden; no se crean eventos en la agencia dueña, auditorías de recepción en la agencia solicitante ni resultados idempotentes.
- Regresión focal `integration inbox API persists metadata-only synthetic events with role and tenant checks`: **1/1 PASS** en PostgreSQL 17 desechable. `npm run verify:local`: **exit 0**; API **1,067 total · 1,065 PASS / 0 FAIL / 2 SKIPPED**, backup/restore, inventario AC-14 **206/206 revisadas · 0 sin mapear**, crosswalk **19/19** y release offline PASS.
- Solo metadata sintética; ningún proveedor conectado. Cubre una ruta de ingestión de Integration Inbox. AC-14 continúa parcial por otras superficies, medición temporal no concluyente, revisión independiente y staging; la corrida diagnóstica sintética no demuestra indistinguibilidad temporal ni aislamiento productivo.

### Suplemento de evidencia T1631 · AC-13 · 9 nov 2026

- Recorrido source-to-sink confirma que el UUID generado por Fastify pasa a `audit_events.request_id` y a reporters de error/access; la clasificación T‑24 lo trata sensible porque puede correlacionarse con un objeto auditado.
- Los dos reporters de stdout/stderr predeterminados emiten campos minimizados sin `requestId`. Un reporter explícito inyectado conserva el UUID validado para sinks privados configurados bajo su propia política.
- Focal de reporters, integración de pool/app y matriz de consumidores/retención **67/67 PASS**; `npm run verify:local` exit 0, API **1.048 PASS / 0 FAIL / 2 SKIPPED**.
- Esto cierra la exposición de UUID en los sinks de proceso predeterminados, no el sink durable/hosting, ACL, retención, correlación autorizada ni revisión independiente AC‑13/T‑24. No se contactaron servicios.

### Suplemento de evidencia T1629 · AC-13 · 9 nov 2026

- Los siete procesos de mantenimiento declarados tienen un entrypoint o wrapper compartido con observaciones minimizadas de ciclo/duración y callbacks preservados; la selección de tipo es cerrada. Contratos focales **52/52 PASS**; `npm run verify:local` salida 0, API **1.047 PASS / 0 FAIL / 2 SKIPPED**.
- Esta wave no llena registries productivas ni configura sink durable, alertas/SLO o staging. Los procesos siguen fallando cerrado sin providers/composición autorizados; AC-13 y readiness permanecen parciales.

### Suplemento de evidencia T1628 · AC-13 · 9 nov 2026

- El reconciliador de sesiones backup/restore ahora mide ciclos con reloj monotónico y el entrypoint de producción genera observaciones minimizadas para inicio, resultados, parada y fallos. Regresión focal **49/49 PASS**; `npm run verify:local` salida 0, API **1.047 PASS / 0 FAIL / 2 SKIPPED**.
- Se comprueba que IDs de agencia/deployment/database/sesión/artefacto y texto de error no se registran. Esta salida estructurada no prueba recepción durable, ACL/retención del sink, alertas, SLO ni staging; AC-13 continúa parcial y T-24 no cambia.

### Suplemento de evidencia T1627 · AC-13 · 9 nov 2026

- El proceso CLI de retención global de backups ahora emite eventos estructurados minimizados (`started`/resultado) y mide duración monotónica. El evento terminal añade borrados y fallos por item; las pruebas verifican que salida de dominio/resumen conserva el contrato y el observer omite IDs, hashes, scope de agencia/claim y texto de error. Focal CLI/worker/formatter **32/32 PASS**; `npm run verify:local` salida 0, API **1.047 PASS / 0 FAIL / 2 SKIPPED**.
- AC-13 permanece **Parcial**: observaciones a stderr no equivalen a almacenamiento durable, alertas, SLO, política de retención del sink ni staging. No se ejecutó backup/purge real ni se conectó proveedor. T-24 sellado y su denominador no cambian.

### Suplemento de evidencia T1552 · AC-18 · 8 nov 2026

- Se reprodujo respuesta tardía de la página de extraction drafts que llegaba después de cambiar desde Policies a Claims. El pager anterior carecía del check de tab visible; ahora comparte el fence común con `requireVisibleTab:true`. Test diferido sintético cubre paginación de documentos y drafts; suites focales **344/344 PASS** e integrada `verify:local` PASS.
- Evidencia local de protección de estado de UI. No valida comportamiento visual de navegador/tenant productivo ni cierra el gate de staging; AC-18 sigue parcial.

### Suplemento de evidencia T1551 · AC-18 · 8 nov 2026

- En una respuesta de cursor diferida, la tab activa cambia de Policies a Claims antes de que llegue la página. El pager anterior podía actualizar el estado Policies en background. `customer-tab-request-scope.test.js` demuestra la respuesta tardía descartada con `requireVisibleTab:true`; el loader real ahora usa el mismo fence. Suites focales **343/343 PASS** e integrada `verify:local` PASS.
- Test de scope local con datos sintéticos; no implica aislamiento en navegador/staging. AC-18 continúa parcial.

### Suplemento de evidencia T1550 · AC-18 · 8 nov 2026

- `applyPolicySourceReadFailure` ejecuta y prueba la transición UI de error: los status 401/403/404 limpian pólizas, documentos, drafts y jobs; un 503 conserva las filas previamente autorizadas. Se usa en paginación de policy documents, drafts/jobs y detalle exacto de draft. Test state transition focal, más contratos **338/338 PASS** e integrada local `verify:local` PASS.
- Evidencia de contrato local con datos sintéticos; no cubre tenant productivo, identidad real ni storage/scanner de staging. AC-18 continúa parcial.

### Suplemento de evidencia T1549 · AC-18 · 8 nov 2026

- `loadLocalPolicyExtractionDraftFromJob` ahora trata 401/403/404 como denegación de lectura y redacta la proyección Policy completa ya cacheada. Los fallos temporales conservan la información todavía autorizada y dejan un mensaje para reintentar. La regresión verificó que el handler anterior no usaba redacción; suites focales **337/337 PASS** e integrada local `verify:local` PASS.
- La evidencia cubre el estado de UI local únicamente; no valida identidad productiva ni escaneo/almacenamiento en staging. AC-18 permanece parcial.

### Suplemento de evidencia T1548 · AC-18 · 8 nov 2026

- Contratos focales verifican que policy-document pagination y lecturas paginadas de extraction drafts/jobs diferencian 401/403/404 de fallos recuperables. Ante denegación, se elimina la proyección previa de policies/documentos/drafts/jobs, cursores y editores; las denegaciones de lecturas anidadas cancelan la aplicación del lote parcial. Regresión previa falló; focal `customer-access-redaction`, `customer-api-tabs-contract` y `navigation-contract`: **336/336 PASS**.
- Es evidencia de manejo de estado UI local. No sustituye la prueba API de control de Mortgage/`policy_source`, el escaneo real ni el gate de staging; AC-18 permanece parcial.

### Suplemento de evidencia T1547 · AC-18 · 8 nov 2026

- En cuarentena de adjuntos, una lectura de claims que terminó después del cambio de agencia se descartaba y limpiaba la lista, pero la acción mostraba un resultado vacío exitoso. `attachment-quarantine-workspace.test.js` reproduce el caso; ahora informa invalidación de contexto y no presenta “0 claims autorizados” como lectura correcta. La respuesta tardía no rellena opciones y no se registra documento. Contratos de cuarentena/intake e i18n PASS.
- Esto cubre solo el estado de UI ante una respuesta obsoleta de selector de claims; no sustituye los gates de Mortgage, escaneo real ni staging. AC-18 continúa parcial.

### Suplemento de evidencia T1546 · AC-15 · 8 nov 2026

- `accounting-source-reader.test.js` verifica que la lectura read-only rechaza una página cuyo sobre no coincide exactamente con la agencia, hoja, cursor, modo, snapshot y versión solicitados. La regresión detectó que el reader anteriormente re-etiquetaba las filas usando el scope de la solicitud sin comprobar el contexto devuelto por el adaptador. Reader focal **8/8 PASS** e integrada local `verify:local` PASS.
- Es un contrato de dominio con fixtures sintéticos; no existe un conector Sheets productivo, no se conectó una cuenta y no se probó egress/staging. AC-15 continúa parcial.

### Suplemento de evidencia T1328 · AC-13 · 7 nov 2026

- El test API/worker ClamAV comprueba eventos reales producidos por PostgreSQL tras un scan sintético: `scan_rejected` contiene únicamente attempt, reason y version; `scan_clean` contiene attempt y version. El actor es la identidad del scanner.
- Assert negativo confirma que filename, texto del fixture, marker, path y SHA-256 no se almacenan en esos eventos. AC-13 continúa parcial; no se midió entrega de logs, retención ni operación de staging.

### Suplemento de evidencia T1327 · AC-12 / AC-18 · 7 nov 2026

- En PostgreSQL 17 desechable, la prueba API `local ClamAV policy source scan keeps marked bytes quarantined and enables extraction only after a clean worker transition` ejecuta el binario ClamAV local contra una `.ndb` temporal generada con fixture sintético.
- El documento marcado se mantiene en cuarentena y el API no encola extracción. El limpio solo se hace `available_internal` tras la transición del worker y entonces se encola extracción. API focal **82/82**; suite **1005/1003 PASS/0 FAIL/2 SKIPPED**.
- Evidencia suplementaria, no cierre de AC: sin firmas oficiales ni ambiente staging; no equivale a malware real ni a despliegue productivo.

### Suplemento de evidencia T1326 · AC-12 · 7 nov 2026

- `npm run test:scanner`: **65/65 PASS**; incluye el smoke del binario ClamAV 1.5.4 sobre un marcador sintético temporal. El malware sintético queda `rejected`, el fixture benigno es `clean`, la `.ndb` no permitida devuelve `unavailable` y la ausencia de política de frescura también falla cerrado.
- El crosswalk enlaza esta prueba como evidencia local suplementaria, sin cambiar el estado de AC-12 ni sus gates. No se descargaron firmas oficiales: siguen no verificadas. No demuestra protección de producción, operación o staging.

**Corte de evidencia integrada:** 6 nov 2026 (T1165). **Estado del pack:** no aprobado para staging; el runtime del API se limita a loopback y fixtures sintéticos. Los estados AC individuales y sus notas de evidencia conservan el corte histórico indicado dentro de cada fila; las decisiones humanas aprobadas se actualizan conforme al registro de decisiones vigente.

## Cómo leer esta matriz

- **Cubierto localmente:** existe una regresión dirigida a la condición esencial descrita. No significa aceptación del producto ni prueba en staging.
- **Parcial:** la prueba cubre parte del criterio, pero quedan condiciones explícitas sin demostrar.
- **Sin evidencia / pendiente:** no encontré una prueba funcional de la conducta descrita.
- **Pendiente de decisión:** hay una recomendación técnica, pero la regla de negocio/seguridad requiere aprobación antes de declarar el criterio cumplido.

Una prueba estática de código o de contrato cuenta como evidencia del guardrail que inspecciona, no como prueba end-to-end del usuario. Las pruebas API se ejecutan en una base temporal local; no usan datos reales ni servicios externos. El archivo de estado más amplio y los límites por área están en [estado de implementación consolidado](../../docs/checkpoints/2026-11-23/ESTADO.md).

### Corte integrado T1165 · 6 nov 2026

- `npm run verify:local`: exit **0**; UI **1203/1203**; API **992 total · 990 PASS / 0 FAIL / 2 SKIPPED**; límites, Control Plane PostgreSQL, backup/restore y build/guards PASS.
- Backup/restore sintético verificó **328 migraciones, 121 tablas, 415 filas y 3 objetos privados**. El cruce vigente reconcilia **19/19 criterios**: 12 cubiertos localmente, 7 parciales, 1 subcriterio sin verificar; **19** conservan aceptación staging-only.
- Readiness: **0 PASS / 36 BLOCKED / 7 NOT VERIFIED**, sin intentos de conexiones externas. Esta evidencia no aprueba staging, producción, IdP, proveedores ni cambios a GitHub Pages.
- Browser QA no verificada en este corte: el controlador no pudo enlazar la pestaña existente. No se abrió otra pestaña ni se atribuye verificación visual.
- El estado AC‑18 continúa parcial por scan y aceptación staging; **D13 sí está aprobado**: cuando Mortgage está oculto, `documents.write` por sí solo no permite registrar metadata ni recibir `policy_source`; se requiere Admin o rol con visibilidad Mortgage. No queda una decisión humana pendiente en AC‑18.
- Informe local: `OCS_WAVE_REPORT_2026-11-06_T1165_FULL_LOCAL_VERIFY.md`.

### Corte integrado 1 nov 2026 · actualización de visibilidad del portal

- `npm run test:api`: **660 aprobadas, 0 fallidas, 1 omitida** (ClamAV opcional) en una DB sintética loopback desechable; la DB de demo no se usó como target. La cobertura ahora incluye política de visibilidad por agencia, proyección con campos minimizados, categorías de solicitudes y carreras de revocación de documentos.
- `npm run test:ui-contracts`: **665/665**; dominio **120/120**; contratos API/OpenAPI, auditoría y persistencia **88/88**; build Vite **103 módulos** y límite de bundle aprobados.
- `git diff --check`, `git diff --cached --check` y `node scripts/check-no-markdown-in-git.js` pasan. Los Markdown de desarrollo continúan ignorados y no rastreados.
- La suite UI es contractual y estática, no verificación visual. La conexión DevTools volvió a colgarse al consultar páginas existentes y se canceló; no se abrieron pestañas ni se afirma QA visual.
- Los preflights productivos siguen cerrados por configuración/composición ausente. No hay IdP, proveedor, staging o cuenta externa conectada; AC-13/T-24 canónico sigue **143/615, `complete:false`**, y Fase 1, revisión independiente y producción siguen abiertos.
- La evidencia automatizada no actualiza por sí sola los estados individuales AC ni constituye aceptación de Producto/Seguridad, walkthrough de navegador o aprobación legal/operativa.

Los números dentro de filas individuales conservan el corte histórico de cada regresión; este corte integrado refleja la última suite completa, no convierte en cubiertos los límites explícitos ni los gates de aprobación externos.

### Revalidación integrada del checkout · 1 nov 2026

- `npm run test:api`: **698 aprobadas, 0 fallidas, 1 omitida opcional** (ClamAV) en la DB scratch `ocs_test_46752_154210d205`; el runner no seleccionó la base demo.
- `npm run test:domain`: **125/125**; `npm run test:ui-contracts`: **771/771**; `npm run build`: **106 módulos**, guardas CSP/bundle y publicación aprobadas; `git diff --check` limpio.
- T-31 actualizado según el bundle actual: ausencia de bloques/atributos de estilo inline y escrituras CSSOM; tema dinámico con valores validados. El hosting aún debe entregar headers anti-framing.
- Chrome conserva dos pestañas y el runtime OCS en `127.0.0.1:5174` devuelve HTTP 200. CUA/DevTools agotaron el tiempo al enlazar la pestaña; no se abrieron pestañas ni se atribuye QA visual desktop/móvil.
- AC-13/T-24 continúa en el último snapshot canónico **143/615 (`complete:false`)**; esta revalidación no recalcula ni altera estados AC individuales, ni cierra revisión independiente, Fase 1 o Gate 2.

## AC-01–AC-19

| Criterio | Estado actual | Evidencia local encontrada | Falta para aceptarlo |
|---|---|---|---|
| AC-01 · crear claim válido y asignarlo | **Cubierto localmente** | `api.test.js`: journey aislado crea cliente→propiedad→policyholder→póliza→claim con assignee licenciado; verifica `claims.assign`, denegación por licencia/región, ETag, lectura por adjuster, auditoría atómica y replay sin duplicados. `full-demo.js` ahora consulta responsables elegibles por región, permite asignación opcional en Cliente 360 y confirma la misma asignación en la respuesta del API. Browser QA en la pestaña Chrome OCS ya abierta creó OCS-1876D463 con Adjuster sintético y observó `claim.created` + `claim.assigned` en Actividad. | Falta recorrido móvil y aceptación de producto/roles; no hay prueba staging ni autenticación productiva. |
| AC-02 · rechazar relaciones cross-tenant | **Cubierto localmente** | `api.test.js`: una sola regresión intenta claim con cliente, propiedad, póliza y policyholder de tenant B usando actor A; además prueba cada relación de tenant B contra cliente A. Confirma 404, conteo de claims intacto en ambos tenants y ningún evento `claim.created`/`claim.assigned` adicional. | La evidencia local no equivale a aceptación de staging; falta repetir bajo identidad/roles de despliegue después de aprobar el modelo de acceso del tenant. |
| AC-03 · tenant derivado de identidad | **Cubierto localmente** | `api.test.js`: campos `agencyId` no declarados en POST body, GET query y PATCH body responden 400; claims, versiones y auditorías de éxito no cambian. En OIDC, cambiar `X-OCS-Agency-ID` a una agencia sin membresía activa devuelve 403 y conserva el claim original. Fastify ya no elimina en silencio propiedades desconocidas. El portal declara los dos parámetros legacy que intencionalmente ignora y deriva scope solo de identidad verificada. | Repetir la matriz con el IdP y roles del despliegue después de aprobar la política de identidad/tenant. |
| AC-04 · rol sin permiso de publicación | **Cubierto localmente** | `api.test.js`: Assistant sin `documents.publish` recibe 403; ETag y metadatos/visibilidad permanecen idénticos, el documento sigue fuera de las proyecciones/contenido del portal y no se crea auditoría `document.published`. | Evidencia solo API en entorno aislado; no sustituye aceptación de roles/Producto ni QA visual o staging. |
| AC-05 · transición permitida | **Cubierto localmente** | `api.test.js`: transición con `If-Match` y precondición documental satisfecha persiste `review` y nueva versión; claim detail y dashboard leen la etapa persistida; timeline muestra `claim.transitioned` y la auditoría guarda from/to/key. | Evidencia de API sobre fixtures sintéticos y DB aislada; falta QA visual y aceptación de negocio/staging. |
| AC-06 · transición inválida o sin precondición | **Cubierto localmente** | `api.test.js`: documento obligatorio archivado produce 422 sin cambio de etapa/versión ni evento `claim.transitioned`; transición sintética no definida devuelve 409 sin mutación ni evento. | Evidencia API con fixtures y DB aislada; requiere QA visual y validación posterior en staging antes de una aceptación de producción. |
| AC-07 · escritura con ETag obsoleto | **Cubierto localmente** | Actualización de claim usa control optimista y audita solo el éxito (`api.test.js`, ≈2618). | Repetir en staging multiinstancia y verificar la UX de recargar/reaplicar conflicto; no es gateado como producción todavía. |
| AC-08 · reintento idempotente | **Cubierto localmente** | `api.test.js`: claim y tarea creados por POST repiten el mismo resultado y crean un solo recurso/evento; assignment y publication repiten el mismo resultado y no duplican auditoría; claim, tarea, assignment y publication rechazan con 409 la misma key acompañada por payload distinto. | Evidencia de API con actores/datos sintéticos y base aislada; faltan aceptación de roles y pruebas de despliegue multiinstancia. |
| AC-09 · documento privado por defecto | **Cubierto localmente** | `api.test.js`: documento clasificado `internal` no aparece en claims del portal; descarga vinculada devuelve 404 y descarga anónima 401. `route-authorization-contract.test.js`: inventario exhaustivo de rutas de bytes, auth verificada en portal, permiso `documents.read` en rutas staff, respuestas attachment/no-store/nosniff y filtros de documentos en actividad/dashboard/workflow. La API local no ofrece índice público ni endpoint de envío de documentos por email; las acciones externas permanecen como propuestas sin ejecución. | Cobertura de las rutas implementadas localmente; aún requiere validar configuración CDN/hosting y controles de correo cuando existan en el despliegue real. |
| AC-10 · publicación a policyholder vinculado | **Cubierto localmente** | `api.test.js`: publica a policyholder vinculado; audita actor, destinatario, revisión y timestamp; la proyección mínima incluye el archivo y la descarga verificada devuelve los bytes. Nueva regresión une login por claim+ZIP, sesión cookie, lista autorizada, bytes idénticos, 404 para documento interno y 401 tras logout/revocación; el otro policyholder y otro claim reciben 404. | La descarga se validó por API con identidad sintética; falta probarla visualmente en navegador mediante el pipeline normal de carga/escaneo, y repetir en staging con el proveedor de identidad aprobado. |
| AC-11 · vínculo ausente o publicación revocada | **Cubierto localmente** | Binding tenant-scoped; identidad no vinculada/revocada deniega portal (≈1013, ≈1428); revocación entre auth y handler vuelve a validar y deniega (≈1181). | Añadir E2E UI y sesión real/revocación de enlace en staging; no hay URLs anónimas ni sesiones productivas en el spike. |
| AC-12 · bytes y scan | **Parcial** | Upload atomizado deja bytes en quarantine; descarga exige scope/integridad/scan (≈3225, ≈3445, ≈3503). `scanner-worker.test.js` prueba clean→available + auditoría, rejected permanece quarantined, unavailable agenda retry, aislamiento tenant y exclusión de doble lease. `npm run test:scanner`: 9/9; `npm run test:clamav-local`: clamscan 1.5.4 detectó firma sintética, fixture inocuo clean con esa firma y DB ausente unavailable. El test con ClamAV oficial sigue omitido sin `CLAMAV_DATABASE_PATH`. | Firmas oficiales frescas y verificación de malware real, ejecución/recuperación operativa en el entorno objetivo, y revisión de seguridad independiente. Las pruebas del worker usan scanner simulado y el smoke solo firma sintética; no demuestran protección antivirus de producción. |
| AC-13 · auditoría minimizada | **Parcial** | Denegaciones no guardan body (≈773); auditoría global omite payload (≈1978); notas internas no escriben texto en eventos (≈3665). Errores API no controlados no pasan el objeto excepción al logger: reportan solo `eventType`, `requestId`, método y ruta; fallos sync y async del reporter se contienen sin alterar la respuesta. Salidas CLI del backup rehearsal y arranque del API QA exponen código de error acotado, no `error.message`. Export de trazabilidad de importación usa proyección API tenant-scoped y allowlist CSV de siete campos; el serializador escapa fórmulas y pruebas rechazan columnas no autorizadas. Export de reportes/firmas de la demo usa únicamente KPIs o filas sintéticas. Nueva regresión usa canario sintético en body y excepción; 500 genérico no lo filtra, reporter y respuesta comparten `traceId`, y una caída del reporter no reemplaza la respuesta. Detalle/summary/workflow de claim, perfil de cliente y feeds de clientes, claims, propiedades, pólizas, documentos e hipotecas usan allowlists. Alta/detalle/edición de propiedad, póliza, documento, hipoteca y tarea, además de feed/lista/detalle/calendario/asignables/checklist, y los claims/documentos/solicitudes del portal y borradores de extracción (candidatos, lista, alta, edición, envío, revisión, destinos y aplicación), además de la recepción/lista/edición de archivos policy_source y publicación/revocación de documentos del portal, serializan estrictamente sus proyecciones; `createdBy`, `policyNumber`, bytes, storage keys y links quedan fuera. Feed de hipotecas por cliente/propiedad conserva proyecciones distintas según el alcance. Waves T289–T304 revisaron y minimizaron callbacks/output de automation schedule, Portal delivery/credential verification, policy extraction, claim export, scanner, backups y retenciones; tests de callbacks sync/async, enums cerrados y resultados allowlisted. Corte T306: API scratch **844 pass / 0 fail / 1 skip opcional ClamAV**, domain **143/143**, UI contracts **846/846**, build/CSP **112 módulos** y Markdown guard PASS. | AC-13 sigue parcial: no existe full-file recibo actualizado del snapshot T-24; otras rutas/artefactos/logs requieren crosswalk por path, revisión independiente y validación de salida en staging. La auditoría de sinks local no mide egress, ni acredita observabilidad/retención productiva. |
| AC-14 · no enumerar objeto inaccesible | **Parcial** | IDs cross-agency no son visibles (≈1514); scope devuelve 404 para entidad no visible en regresiones de creación/lectura. GET incluye cliente, custom fields e hipotecas de cliente, claim, propiedad, póliza, vistas claim/tarea, aprobación, workflow draft, import batch, docs de claim y policy intake. La lista de hipotecas se prueba con un lender sintético existente en tenant B: desde A coincide con UUID de cliente inexistente en 404, tipo de contenido, problema normalizado sin `traceId` y longitud. PATCH de hipoteca también iguala una hipoteca de B con su ID inexistente; la fila sintética conserva lender, estado y versión. La timeline de cliente se prueba ante auditoría sintética existente de B e ID desconocido: ambas responden con página vacía 200 sin filtrar el evento. Claim notes ahora comparan lectura, alta en claim ajeno y edición de nota ajena contra referencias inexistentes, con igual respuesta 404 normalizada y sin modificar el texto/versión ni añadir auditoría. `PATCH /v1/agency/custom-fields/:fieldId` compara un campo de la agencia B con un UUID inexistente; ambos producen 404 equivalentes y el campo/version/auditoría permanecen intactos. La búsqueda paginada de lineage de importación oculta un source record de B y devuelve la misma página vacía que un término desconocido. PATCH/DELETE de policyholder, PUT de publicación de documento, GET/PATCH de portal request, GET/PATCH de mitigation share, POST de creación de mitigation share y POST de assignment sobre otro tenant se comparan con IDs inexistentes; las altas de metadata, carga directa y recepción binaria de `policy_source` también comparan objeto de otra agencia con referencia inexistente, confirmando forma y tamaño equivalentes y cero documentos adicionales; recursos reales quedan intactos: documento interno y sin evento, solicitud portal `new`, share único/activo v1, claim conserva assigned/version y sin evento `claim.assigned`. El historial de jobs de extracción compara agencia, cliente, documento y filtro en el cursor firmado; la paginación no duplica IDs, un cursor con otro filtro se rechaza, otro tenant recibe página vacía y un job ajeno devuelve 404. Un admin revisor de la misma agencia lista y abre el job de otro miembro. Además, los endpoints de `apply-targets` y `apply` exigen `clients.read`, `documents.read`, `documents.review_extraction` y `clients.write`; un rol sintético con solo revisión y escritura recibe 403 sin leer destinos ni aplicar cambios. OpenAPI documenta los mismos cuatro permisos. `npm run test:api`: 234 pass, 0 fail, 1 skip opcional ClamAV. | Las rutas de export de claims tienen cobertura integrada documentada en los suplementos T-38–T-40: ocultación de artefacto/job foreign-tenant, descargas y mutaciones denegadas, e invariancia de estado/auditoría/idempotencia. Los tests existentes cubren revocación de claims.read y Support/JIT exact-claim. Continúan pendientes otras familias AC-14, medición temporal y revisión independiente de canales laterales; la igualdad de forma no prueba igualdad temporal. |
| AC-15 · fuente contable inmutable | **Parcial** | Mirror contable con cinco filas sintéticas, lectura por cursor, SELECT-only en filas fuente, RLS por tenant, opciones de claim minimizadas, anotaciones versionadas con ETag, idempotencia y auditoría sin texto de nota. La UI local aporta búsqueda, filtros, orden, paginación, estados y CRUD con confirmación; KPIs siguen filas filtradas. En localhost, Chrome escritorio/móvil verificó fuente/filtro, cero overflow a 390×844, primera página de 3, fallo de red conservando filas y retry que completa 5 filas únicas. Snapshot permanece inmutable. Corte revalidado: `test:api` 224 pass / 0 fail / 1 skip opcional ClamAV; `test:ui-contracts` 290/290; build y guardas pasan. | No existe conector ni sincronización real con Sheets; no se ha validado en staging, ni la ruta de salida de un proveedor real. El flujo local con fixtures no equivale a aprobación de Producto ni revisión independiente. No usar datos bancarios/customer reales en este slice. |
| AC-16 · entorno sin efectos externos | **Parcial** | `server/test/api.test.js`: la regresión `approving every external-action proposal type changes only its local approval record` crea, somete y aprueba nueve tipos (`email_draft`, `sms_draft`, `call_note`, `document_generation`, `portal_update`, `ai_proposal`, `payment_proposal`, `signature_packet`, `workflow_change`) y confirma que solo cambian aprobación/auditoría; conteos de claims, tareas, documentos, solicitudes de portal y asociaciones de email permanecen iguales. La prueba de solicitudes de aprobación cubre `email_classification`: falta/forma inválida del source se rechaza, draft sin claim no se puede someter, aprobación humana crea asociación local atómica, rechazo no crea asociación y un conflicto no sobrescribe una asociación concurrente. Suite API scratch vigente: **232 aprobadas, 0 fallidas, 1 omitida** (ClamAV oficial). | No mide egreso de red ni escaneo de secretos, no está desplegada en staging y no hay proveedores conectados; falta instrumentar la política de salida en el entorno objetivo y revisar configuración/secrets antes del Gate 3. Las pruebas DB demuestran que aprobar no ejecuta side effects de negocio, no que una futura integración live esté aislada.
| AC-17 · creación no amplía scope del Assistant | **Cubierto localmente** | Regresión intenta crear claim con cliente/property/policy/policyholder del mismo tenant pero fuera del scope, espera 404 y confirma que no cambia el conteo (≈1956 y evidencia específica del AC en el acceptance pack). | Repetir en staging cuando la política de acceso del tenant esté aprobada; la regla actual del spike es fija. |
| AC-18 · mortgage oculto y `policy_source` | **Parcial · D13 aprobado; falta staging** | `server/app.js` aplica la visibilidad mortgage al registro de metadata, recepción binaria atómica y carga a metadata registrada; cuando está oculto deniega antes de escribir. Revalida el permiso actual en replays idempotentes. `server/test/api.test.js`: “mortgage-hidden roles cannot register, receive, or replay policy-source documents” confirma que las tres entradas no dejan filas/bytes y que ocultar permiso impide replay; otras pruebas cubren descarga, borradores de extracción, listas y proyecciones. Suite scratch histórica de la fila: **260 pass / 0 fail / 1 skip opcional ClamAV**. D13 fue aprobada y la referencia técnica aprobada está en `docs/references/approved-production-decisions.md`; la selección alternativa no contiene el registro interno completo. | Validar en staging el scan y la recepción desplegada; AC‑18 permanece parcial hasta demostrar el control con identidad, escáner y almacenamiento del entorno objetivo. |
| AC-19 · login portal y step-up | **Parcial · evidencia local actualizada T2316** | Constructor productivo con pg.Pool/PostgreSQL real y Chrome sobre build: configuración por agencia, selección de canal verificado inicialmente vacía, outbox/worker local con OTP sólo RAM y sin demoCode, cookie HttpOnly/Secure/Strict, restore/logout, claims vinculados, Welcome, documentos publicados y solicitudes idempotentes; revocaciones SQL reales. T2315/T2316 distinguen TLS/sink/almacenamiento/precondiciones sintéticos de autoridades productivas. API635P2S/515opsT2313 conserva contratos de email/teléfono, anti-enumeración y throttle compartido; no nueva completa394. Auditoría criterio por criterio y navegación/CTA actual en `tasks/OCS_PORTAL23_CRITERIA_AUDIT_2026-11-19_T2316.md`. | Política base de Gate1 aprobada, no se pregunta otra vez. No demostrados recovery asistido, abuso avanzado, operación/credenciales/IdP/proveedores reales, revisión independiente y staging del entorno autorizado. Native del preview usa fixture de componente, no sesión StaffOIDC real. Último salto DB de test es loopback plaintext. No cierre de AC19/Portal23/Fase1 ni producción. |

## Resultado del cruce

- 12 criterios están cubiertos localmente en su condición esencial (AC-01–AC-11 y AC-17).
- 7 criterios son parciales (AC-12–AC-16, AC-18 y AC-19); AC-18 tiene guardas locales implementadas y D13 aprobada, pero conserva el gate de staging. Los tres baselines de Gate 1 están aprobados 3/3; esto no crea pendientes dentro de ese gate.
- Ninguno de estos estados equivale a aprobación de negocio o seguridad, aceptación integral del slice ni autorización para staging/producción. El pack y Gate 1 siguen abiertos.

**Evidencia global revalidada en el corte AC-19:** `npm run test:api` en base scratch loopback `ocs_test_70100_727e0a5928`: 224 pass, 0 fail, 1 skip opcional ClamAV; `npm run test:ui-contracts`: 290/290; contrato de rutas API: 22/22; build y guarda de Markdown pasan. Browser QA local a 1280/390 px cubrió los dos métodos de login, proyección ligada, cierre de sesión y revocación; el ciclo de solicitudes también se probó visualmente. La descarga de archivo publicado quedó verificada por API con sesión cookie, no visualmente, porque el QA local no cuenta con documento publicado ni scanner activo. Esto no equivale a QA de staging, MFA/IdP productivo ni aceptación integral.

## Evidencia adicional AC-19 · proyección del portal sin nombres de etapa · 25 oct 2026

- Encontré en la vista cliente autenticada los nombres de etapa de workflow interno (`intake`, `review`) y los eliminé de la respuesta portal. El API ahora publica solo `in_progress` o `completed`; el cliente presenta “En curso” o “Cerrado”.
- Dominio: **72/72**; UI contracts: **321/321**; API scratch `ocs_test_10299_f912cba821`: **259 pass / 0 fail / 1 skip** opcional por fixture oficial ClamAV; build, guardias y `git diff --check` pasan.
- Chrome en la pestaña OCS existente confirmó seis claims sintéticos y el selector de solicitudes con estados legibles, sin `intake`/`review`. Se verificaron cambios del contrato y la transición de claim cerrado/reabierto por pruebas API.
- AC-19 sigue parcial: no convierte el código local en MFA ni demuestra recovery, límite compartido multiinstancia o proveedor de identidad productivo. La vista de escritorio observada no es matriz móvil ni aceptación integral.

## Evidencia adicional AC-19 · challenge ligado a intent local · 2 nov 2026

- Migración 283 ata cada challenge nuevo al intent `portal_delivery_outbox` tenant-scoped creado atómicamente. El completion gate rechaza challenge sin vínculo; la prueba API confirma 401 y cero sesiones agregadas.
- Las filas `local_capture/simulated` no contienen dirección, destino, mensaje ni ciphertext. El canal `email` es solo etiqueta de la simulación; no consta selección ni verificación de canal para entrega real.
- API/DB completa **833 PASS / 0 FAIL / 1 SKIP**; prueba focal actualizada **74/74 PASS**; build **111 módulos** y frontera de bundle aprobadas. Sin browser QA para este cambio API/SQL ni servicios externos.
- AC-19 permanece parcial: no existe producer provider-mode cifrado habilitado para portal; el endpoint productivo devuelve 503. No equivale a MFA ni entrega efectiva. Gate 2/Fase 1 continúan abiertos y T-24 permanece **143/615 (`complete:false`)**.

## Evidencia adicional AC-19 · configuración de custodia de clave de entrega · 2 nov 2026

- El contrato de producción requiere ahora una referencia diferenciada para el keyring de cifrado del outbox; el adapter sintético lo entrega versionado, parser valida clave activa/256 bits/límite de ocho y el bundle retiene versiones previas para rotación y limpia los bytes al cierre.
- Configuración, bundle, preparación, composición y parser **35/35 PASS**; tests de notificaciones **48/48 PASS**; build **111 módulos** y frontera del bundle PASS.
- Este cambio no conecta el keyring al producer ni registra una key activa en DB; no se leyeron secretos reales. El login productivo permanece 503; AC-19 sigue parcial y T-24 **143/615 (`complete:false`)**.

## Evidencia adicional AC-14 · reglas de automatización · 25 oct 2026

- La regresión compara `GET`, `PATCH` y `POST .../:ruleId/dry-run` para una regla de otro tenant frente a un ID inexistente. Las respuestas coinciden en estado, cuerpo normalizado sin `traceId`, tipo de contenido y longitud; el listado del tenant B permanece vacío.
- Tras los intentos, la regla sintética conserva nombre, versión y estado; no se añade auditoría de actualización ni de dry-run.
- Corte API en base scratch loopback: **260 pass / 0 fail / 1 skip** (firmas oficiales de ClamAV ausentes). `ocs_local` no se usó.
- AC-14 queda parcial: falta cubrir las demás subrutas/exportaciones y medir canales laterales; esta prueba solo cierra los dos endpoints de automatización.

## Evidencia adicional AC-14 · ciclo de vida de clientes · 25 oct 2026

- Para un cliente sintético de tenant B, `DELETE /v1/clients/:clientId` y `POST /v1/clients/:clientId/restore` responden igual que con un ID inexistente: mismo 404, problema normalizado, tipo de contenido y tamaño.
- La fila conserva estado/versión y no aparece ningún evento de auditoría adicional. La comparación corre con datos fixture en la base scratch, sin tocar `ocs_local`.
- Suite API: **260 pass / 0 fail / 1 skip** (fixture oficial ClamAV ausente); el test de rutas/OpenAPI también pasa.
- AC-14 sigue parcial para el resto de endpoints, exportaciones y canales laterales; el resultado cubre solo estas dos acciones de cliente.

## Evidencia adicional AC-14 · jobs de extracción de pólizas · 25 oct 2026

- Con un actor sintético de la agencia B y la visibilidad hipotecaria habilitada solo para esta fixture, el detalle y la cancelación de un job de A producen la misma respuesta 404 normalizada y de igual longitud que un job inexistente. Así la prueba distingue aislamiento tenant de una denegación causada únicamente por mortgage visibility.
- El job sigue `queued`, `attempts=0` y sin auditoría nueva; la visibilidad sintética de B se restaura en `finally`.
- Suite API: **260 pass / 0 fail / 1 skip** (ClamAV oficial ausente), en DB scratch loopback que se elimina al terminar.
- AC-14 permanece parcial para otras rutas, exportaciones y canales laterales.

## Wave · replay de extracción de póliza minimizado · 2026-10-29

- `policy.extraction.apply` retiene solo IDs y marcadores de forma en su idempotency response. La respuesta se vuelve a proyectar desde filas tenant/client-bound con nueva comprobación de alcance y visibilidad.
- Migración 217 limpia snapshots existentes; la fixture de migración 128 y el test del API validan que no se persiste `lossDate`.
- Suite API en DB aislada: **499 pass / 0 fail / 1 skip** opcional ClamAV; UI contracts **527/527**; build Vite **88 módulos** + bundle boundary; CI workflow y rutas **50/50** pasan.
- `ocs_local` no se migró. No se conectó servicio ni se inició runtime productivo. QA de navegador no ejecutado en esta wave. AC-13/T-24 independiente y operación productiva permanecen abiertas.
- Siguiente: continuar con replay/export/telemetría AC-13, y cotejar expiración/retención en código y migraciones antes de otra reducción de sinks.

## Wave · replay y retención de identidad/approval/portal/comunicaciones · 2026-10-29

- Los retries de contacto, approval, portal y asociaciones email/phone se rehidratan desde estado actual bajo permisos/relaciones vigentes; challenge replay oculta el código one-time. Export/import/jobs siguen ID-only o sin payload según el caso.
- Contrato estático que obliga a inventariar el snapshot de toda llamada `idempotentTx`: **51/51**. Suite API+migraciones en DB scratch: **500 pass / 0 fail / 1 skip** (ClamAV oficial opcional).
- Retención revisada: 24 horas; cleanup por request y worker local con lotes, prueba de expiración cross-tenant aprobada. No se compuso worker para producción; base `ocs_local` y servicios externos intactos.
- AC-13 y T-24 no están cerrados: falta revisión independiente de todos los sinks y revisar observabilidad/logging/exportaciones completos. Siguiente: terminar ese inventario y solo después decidir la composición de los workers productivos.

## Wave · AC-13 sinks operativos, expiración y exportaciones · 2026-10-29

- API `logger: false`; el reporter de error contiene canarios de cuerpo/excepción y solo recibe `eventType`, método y request ID. Workers/CLIs inspeccionados emiten estados, conteos agregados, resúmenes allowlisted o error codes bounded. Tests focados de sinks **25/25**.
- Retention taxonomy: **61 clases** asignadas a tablas/scope; solo clases con lifecycle tenant-safe tienen preview; preview nunca ejecuta purge. Matriz local `tasks/security/retention-execution-matrix.md` detalla los purgers existentes y clases sin executor. Retención/persistence **21/21**; preview UI/domain **4/4**.
- Claim export: CSV de allowlist (8 columnas), máximo 1.000 rows/1 MiB, neutralización de fórmulas, `private, no-store`, creador/tenant scoped, claim scope revalidado en list/replay/download, locks frente a revocación y expiry, bytes verificados por hash/tamaño. Ventana de recuperación de purge mínimo 24 h después de expiry. Job history carece de executor de purge y queda pendiente de policy.
- Evidencia integrada de esta ejecución: API scratch loopback **500 pass / 0 fail / 1 skip** (ClamAV oficial opcional); export CSV/retention/worker **13/13**; API authorization contract **51/51**; operational sinks **25/25**; build **88 módulos** + bundle boundary; guardia Git confirma **0 Markdown rastreados**. `git diff --check` limpio. No se modificó DB persistente, no hubo browser QA y no se contactó servicio externo.
- **AC-13 sigue parcial**: código y tests locales no prueban proveedores/log aggregation futuros ni sustituyen T-24 independiente/revisión de Producto/Seguridad. Faltan decisión de retención por clase, ejecutores aprobados, observabilidad production y verificación visual pendiente.

## Evidencia adicional AC-13 · minimización del resumen de exportación · 2026-10-29

- El CSV de exportación síncrona ya no incluye el UUID interno del miembro seleccionado en `Applied filters`; usa la misma etiqueta genérica que el worker asíncrono. La regresión de filtros verifica resultado funcional y ausencia del UUID.
- Revisión focal de HTML: los filtros financieros escriben texto/selección mediante propiedades DOM; valores de propiedades usan `textContent`. UI financiera **4/4**; suite API aislada **500 pass / 0 fail / 1 skip** opcional ClamAV; build **88 módulos** + bundle boundary y guardia Markdown pasan.
- El cambio cubre estos dos sinks puntuales. No equivale a un barrido completo del diff ni cierra AC-13/T-24; la revisión continua por familias y requiere revisión independiente.

## Evidencia adicional AC-13 · replay y errores operativos · 2026-10-29

- El contrato `idempotency-snapshot-coverage` exige que cada operación idempotente tenga un reducer explícito; el replay serializa el scope actor/tenant/operación y revalida acceso antes de devolver la proyección actual. El reporter API reconstruye un evento mínimo de `requestId` y método, con fallos del sink contenidos.
- `server/test/idempotency-snapshot-coverage.test.js`, `error-reporting.test.js`, `safe-operational-error.test.js` y `route-authorization-contract.test.js`: **58/58**.
- Es evidencia de contratos compartidos y pruebas locales, no de todos los sinks de producción futuros. AC-13 y T-24 siguen parciales; no se revisó visualmente el navegador.

#### Revalidación portal + worker de exportación · 2026-11-01
- Suite API: **648 pass / 0 fail / 1 skip opcional ClamAV**, 649 total; DB loopback efímera `ocs_test_47592_c7e387c996`. `ocs_local` permanece sin cambios.
- Domain **120/120**, UI contracts **664/664**, build 103 módulos y bundle boundary aprobados.
- Sin verificación visual en navegador en esta ejecución. El test cubre el worker con datos sintéticos; no configura storage, scanner ni worker productivos.

#### Carrera de archivado del cliente frente a extracción · 2026-11-01
- La lectura de fuente privada bloquea el registro de cliente mientras comprueba `status='active'`; un archivo concurrente que confirme antes de la lectura impide acceso a bytes (`POLICY_SOURCE_UNAVAILABLE`).
- Migración 233 otorga lock privilege al rol interno, no al login `ocs_policy_worker`; cobertura de privilegios en API.
- API focal 63/63; integrada 648 pass / 0 fail / 1 skip opcional ClamAV en `ocs_test_56188_57645c002a`; domain 120/120; UI 664/664; build 103 módulos y bundle boundary.
- Alcance limitado a carrera de archivado de cliente y lectura de fuente; no prueba producción ni cierra AC-13/T-24.

#### Autorización de policy extraction · client + membership · 2026-11-01
- E2E mantiene el lock de cliente y de membresía solicitante durante la verificación/lectura de fuente. Archivo/suspensión concurrente que gana hace fallar cerrado antes de entregar bytes.
- La cobertura de permisos comprueba `UPDATE(status)` del rol interno de transición y denegación a la identidad de worker.
- Validación focal 63/63; API 648 pass / 0 fail / 1 skip opcional ClamAV; domain 120/120; UI 664/664; build 103 módulos y bundle boundary. DB API desechable `ocs_test_57650_7760026bbc`.
- No es verificación de proveedores productivos, ni cubre revocación dinámica de capabilities/access policies; AC-13/T-24 permanece incompleto.

## Suplemento de evidencia · AC-13 · CLI local y fixtures · 1 nov 2026

El runner `server/test/run-api-tests.js` y los lanzadores de fixtures de navegador ya no interpolan `error.message` al reportar preparación/limpieza: usan `formatSafeOperationalFailure` y su lista cerrada de códigos. `policy-extraction-worker-sigterm-child.js` también retira el mensaje de excepción del output. `server/test/local-database-boundary.test.js` protege que esos cinco scripts no introduzcan `error.message`/`error.stack`, y el test existente de `safe-operational-error` verifica que el formatter no incluye canarios sintéticos. Verificación: boundary + formatter **19/19**; `npm run test:api` **667 pass / 0 fail / 1 skip opcional ClamAV** en base `ocs_test_84969_cfe507fc6f` de loopback desechable; UI **712/712**; build/bundle boundary aprobado.

Límite: esto cubre los mensajes de fallo de los runners nombrados, no demuestra ausencia de canales laterales o sinks futuros. AC-13 continúa **Parcial**; no se modifica el scan sellado AC-13/T-24, no se declara review independiente ni QA visual, y no aprueba staging/producción.

### Suplemento AC-13 · inventario de log sinks · 1 nov 2026

`server/test/error-reporting.test.js` recorre los scripts JavaScript del servidor y prohíbe interpolar `error.message`, `error.stack` o `JSON.stringify(error|err|cause)` dentro de sinks stdout/stderr/console/logger; la verificación cubre también CLIs/fixtures locales y workers. La prueba focal pasa **3/3**. Suite API aislada: **668 pass / 0 fail / 1 skip** opcional ClamAV; UI **712/712**; build y guard CSP/bundle pasan.

Alcance limitado: el contrato identifica sinks de excepción; no demuestra que todo campo permitido para logging esté minimizado, no mide canales laterales y no es revisión independiente ni DAST. AC-13 permanece **Parcial** y el snapshot AC-13/T-24 sellado sigue sin modificarse.


### T-24 · actividad y documentos hipotecarios enlazados · 2026-11-01
- [x] Revalidé la regresión API `mortgage statement documents follow mortgage visibility across document APIs`: niega list/detail aunque `documentAccess=all`, excluye eventos del documento de actividad de claim/cliente/dashboard, conserva registros para Admin y revisa proyecciones de cliente/claim/summary/dashboard sin prestamista. También valida la descarga/metadata protegidas y que ocultar hipoteca no sea eludido con visibilidad documental genérica.
- [x] La suite del runner focal `OCS_TEST_NAME_PATTERN='mortgage statement documents follow mortgage visibility' npm run test:api` pasó **63/63** (API test focal + contratos auxiliares); base loopback scratch `ocs_test_90872_8726d43dd2`, sin alterar demo local. Los contratos estáticos registran los tres sinks de actividad y `readableDocumentSql` en listas.
- [ ] Sin hallazgo nuevo en este sink. No se modifica la matriz sellada AC-13/T-24 **143/615** ni se declara cierre; esta evidencia API no equivale a QA visual, DAST o review independiente. Fase 1/Gate 2 siguen abiertos; nada publicado/conectado.
- **Siguiente:** terminar el cotejo de otras superficies de actividad/documentos y sinks de exportación/logging que queden fuera de la cobertura anterior; mantener cada avance como suplemento local, no alterar el snapshot canónico.


### Suplemento AC-13/T-24 · valores hipotecarios excluidos de auditoría · 2026-11-01
- [x] La lista de claves de contenido prohibidas ya incluía `lendername` y `loanaccountnumber`; extendí la regresión de alias para que intente explícitamente `lenderName` y `loanAccountNumber`, además de `mortgageAccount`. El filtro API y el de PostgreSQL se contrastan en el mismo archivo de contratos.
- [x] `node --test server/test/audit-changes.test.js`: **29/29**. Cotejo API de documentos/actividad hipotecaria: **63/63** en DB scratch loopback `ocs_test_90872_8726d43dd2`.
- [ ] Sin cambio de runtime ni de schema, sin purgas ni servicios externos. Esto aumenta la cobertura de dos aliases; no demuestra minimización completa de cada dato en todos los sinks. AC-13/T-24 sigue **143/615**, `complete:false`; revisión independiente, QA visual y gates abiertos.
- **Siguiente:** seguir el mapa de escrituras/leídos de auditoría y logs para hallar sinks sin prueba de canarios sensibles; mantener build/API y browser evidence por separado.


### Suplemento AC-13 · búsqueda multilinea de excepciones en sinks · 2026-11-01
`server/test/error-reporting.test.js` ahora analiza desde cada llamada de `stdout/stderr/console/logger` hasta el siguiente `;` (límite 2 KB) para encontrar `error.message`, `error.stack` y serialización directa `JSON.stringify(error|err|cause)`, incluso en argumentos repartidos en varias líneas. Tres canarios multilinea positivos y un formatter seguro negativo; test focal **4/4**. Suite API scratch `ocs_test_92251_53cd1c1ac0`: **669 pass / 0 fail / 1 skip**; UI **712/712**; build 105 módulos + CSP/bundle boundary; diff check limpio.

Límite: esto amplía el guard lexical, no es parser AST y su terminador por `;`/ventana acotada no detecta todos los sinks posibles ni examina payload de proveedores. AC-13/T-24 sigue Parcial y el snapshot 143/615 no cambia. QA visual, revisión independiente y configuración de producción pendientes.

### Suplemento AC-13 · serialización de resúmenes CLI · 1 nov 2026
El contrato de `inspectContactChallengeKeyUsage` ahora prueba el JSON consumido por `contact-challenge-key-usage-cli.js`: incluye `status` y `commitmentMatches`, excluye bytes de la clave HMAC y el commitment del registro. La suite focal combinada `contact-challenge-key-usage`, `backup-worker-cli` y `storage-reconcile` pasó **29/29**. El código existente de backup valida sus campos de salida en `safeSummary()` y falla sin error crudo; storage reconcile devuelve únicamente modo y conteos. Esto no cubre todos los procesos/loggers, salida de proveedores, errores indirectos ni canales laterales. AC-13/T-24 continúa parcial; snapshot canónico **143/615**, sin afirmar Gate 2, producción o auditoría independiente.

### Extensión AC-13 · formatter del worker scanner · 1 nov 2026
La prueba `scanner worker status formatter allowlists provider status and emits only safe aggregate counts` inyecta estado con CR/LF y canarios de tenant, documento y credencial. La salida es `unknown` más `processed` solo cuando es entero seguro no negativo; valores de conteo textuales o negativos se omiten. Combinada con key usage, backup CLI y storage reconcile: **37/37**. No se cambió el runtime en esta extensión. Límite observado: `runProductionDocumentScannerWorker` propaga fallas a sus callers programáticos; el entrypoint CLI las captura y redacta. AC-13/T-24 sigue parcial (**143/615**).

#### Suites de consumidores AC-13 · workers y notificaciones · 1 nov 2026
Verificación relacionada tras el cambio de contratos: scanner **36/36**, policy extraction **18/18**, export workers **20/20**, notifications **19/19** (**93/93**). Alcance: worker registries vacíos en production, preflights locales read-only, errores/redacción, status allowlistado, extracción sintética y resúmenes agregados de key usage. No se inició infraestructura productiva. Estas suites no son review independiente ni cubren otras familias CLI; AC-13/T-24 sigue parcial.

### Wave AC-13 · resultados de purgas · 1 nov 2026
Las purgas de idempotency y rate-limit ahora aceptan solo `rowCount` numérico seguro dentro del tamaño de lote y una suma no desbordada. La purga de jobs de extracción limita cada delete a 0/1, comprueba el total antes de commit y revierte ante un conteo inválido. Los tres workers verifican otra vez el resultado del purger antes de emitir su callback; un valor mal formado genera únicamente `UNSPECIFIED`. Pruebas focales **13/13**; API aislada loopback `ocs_test_96051_7385b64da4`: **672/0/1 skip opcional ClamAV**; build 105 módulos + CSP/bundle boundary; `git diff --check`; Markdown no rastreado. No se ejecutó purga real. AC-13/T-24 sigue parcial y snapshot **143/615**.

### Extensión AC-13 · OIDC, challenges y export retention · 1 nov 2026
Los procedimientos OIDC exigen conteo numérico entero dentro del batch y total sin overflow; el worker valida el agregado antes de publicarlo. Expiración de challenges exige conteo entero seguro por agencia y batch y vuelve a validar en el worker. Claim export retention limita update/delete por registro a 0/1, verifica suma previa a commit y no toca storage si el estado de expiración devuelve conteo mal formado; su worker bloquea resultados agregados inválidos. Pruebas focales **13/13**, suite API **672 pass / 0 fail / 1 skip opcional ClamAV** en base desechable `ocs_test_97594_549effcf1c`, build 105 módulos + guard CSP/bundle, Markdown guard y diff check aprobados. No hubo purga real. AC-13/T-24 continúa parcial; snapshot **143/615**.
Revalidación posterior que incluye las tres familias nuevas: `npm run test:api` **672 pass / 0 fail / 1 skip** (ClamAV opcional); `npm run build` completó 105 módulos y pasó el bundle boundary/CSP; publicación Markdown prohibida confirmada y whitespace de 17 archivos fuente verificado.

### Wave AC-13 · formatters de worker y barrido de CLI · 1 nov 2026
Se añadieron formatters allowlistados al output de scanner local, worker local de extracción y worker local de export. Status desconocidos o con saltos de línea se convierten en `unknown`; el scanner solo emite retry entero de 1..3600s. Suite scanner **37/37**, policy extraction **19/19**, exports **23/23**; API scratch `ocs_test_1113_07788810e6`: **672/0/1 skip opcional ClamAV**; build 105 módulos + CSP/bundle boundary; Markdown guard y whitespace de 6 archivos aprobados. El inventario CLI fue revisión estática apoyada por contratos dirigidos: los demás mensajes se observaron como fijos, nombres de variables/migraciones o agregados acotados. No es análisis AST/DAST, observabilidad productiva ni revisión independiente. AC-13/T-24 sigue parcial, **143/615**.

### T-24 · escritura de visibilidad portal y esquema cerrado · 1 nov 2026
Se añadieron aserciones API para `PUT /v1/agency/portal-visibility`: un Adjuster recibe 403; un administrador con `providerToken` adicional recibe 400; una lectura posterior conserva ETag y `version: 0`, confirmando que no cambió la política. `npm run test:api`: **672 pass / 0 fail / 1 skip** (ClamAV opcional), DB aislada `ocs_test_2943_da312c4cc2`. El Markdown guard pasa. Es evidencia de autorización/esquema en esta ruta, no QA visual, DAST, revisión independiente ni cierre T-24; snapshot **143/615** permanece parcial.

### T-24 · redacción del filtro de responsable · 1 nov 2026
La UI de Reports ya eliminaba exports, responsables, jobs y cursores al recibir 403, pero mantenía `assigneeMembershipId` en el estado de filtros. `redactLocalClaimExportReadState` ahora lo vacía; un contrato verifica ese comportamiento. Evidencia: redactor focal **3/3**, suite UI **712/712**, build **105 módulos** + CSP/bundle boundary y diff check aprobados. Es limpieza de estado cliente, no QA visual; API **672/0/1 skip** se refiere a la extensión API anterior. T-24/AC-13 permanece parcial y revisión independiente pendiente.

### T-24 · revocación concurrente en reportes y plantilla Welcome · 1 nov 2026
Se halló y corrigió que `GET /v1/reports/assignees`, `GET /v1/agency/welcome-template` y su historial no mantenían `claims.read` bloqueado durante la proyección. Ahora revalidan la capability dentro de la transacción. Las rutas de editar/restaurar Welcome y su replay bloquean `claims.read` + `approvals.write`. Pruebas con revocación concurrente confirman espera por el row lock y 403 si la revocación confirma primero. Suite focal **65/65** (`ocs_test_5315_60551db2bf`); API completa **674 pass / 0 fail / 1 skip** opcional ClamAV (`ocs_test_5423_69501ae049`). Guard de Markdown y `git diff --check` pasan. AC-13/T-24 **143/615** permanece sellado/parcial; no equivale a revisión independiente, QA visual ni cierre de Gate 2.

### T-24 · serialización de campos personalizados · 1 nov 2026
Las rutas GET de campos personalizados revalidan `clients.read`/`claims.read` dentro de la transacción; estado archivado exige también `agency.access.manage` vigente. Create/update y replay bloquean `agency.access.manage`. El test concurrente cubre listas/detalles de cliente y claim: focal **63/63** en `ocs_test_8685_d4c32416a0`; suite API **676 pass / 0 fail / 1 skip** opcional ClamAV en `ocs_test_8801_3d6209cf0f`. Fixtures sintéticos en DB aislada. Las carreras de mutación aún no tienen canario específico; AC-13/T-24 sigue **143/615**, QA visual y revisión independiente pendientes.

### T-24 · listas de propuestas contra revocación · 1 nov 2026
Workflow, document-template y automation proposal lists ahora esperan el bloqueo de su capability (`workflows.manage`, `documents.templates.manage`, `automations.manage`) en la transacción de lectura. Regresión concurrente de las tres: **63/63** en `ocs_test_9583_3f7f3a8381`; API completa posterior **677 pass / 0 fail / 1 skip** opcional ClamAV en `ocs_test_9680_6b0540bbee`. Este suplemento aún no cubre todos los detalles, previews ni mutations/replays de las familias; el snapshot AC-13/T-24 permanece **143/615** parcial.

### T-24 · proposals con revalidación transaccional · 1 nov 2026
En workflows, document templates y automations se revalidan capabilities vigentes durante detalle/preview, listados de previews, create/update, replay idempotente y operaciones de publish/rollback/generación correspondientes. Suite focal `workflow|template|automation`: **94 pass / 0 fail / 1 skip** opcional; API completa **677 pass / 0 fail / 1 skip** en DB aislada `ocs_test_11238_63378ce000`; syntax, diff check y Markdown guard pasan. Cobertura concurrente específica sigue concentrada en las listas; no se cuentan todas las carreras de mutation/replay como probadas. Snapshot AC-13/T-24 continúa parcial **143/615**; Gate 2, browser y revisión independiente abiertos.

### T-24 · carreras directas para proposal projections y mutations · 1 nov 2026
Regresión de capability revocation cubre lista, detalle y preview/dry-run para workflow, document template y automation (**64/64**, `ocs_test_13220_dfeef924a4`); otra cubre updates y replay de create en esas familias (**63/63**, `ocs_test_12749_31079b8c4f`). Suite API completa **678 pass / 0 fail / 1 skip** opcional ClamAV, scratch `ocs_test_13319_8a4eb86f9c`. No se ejercitan directamente carreras de fresh create, publish/rollback ni artifact generation/replay; AC-13/T-24 continúa parcial **143/615**.

### T-24 · fresh create se detiene con revocación concurrente · 1 nov 2026
Prueba API inicia fresh create para workflow, document template y automation mientras la transacción de revocación mantiene el capability row; los tres esperan, reciben 403 después del commit y no dejan filas de propuesta. Focal writers **63/63** (`ocs_test_14077_80de406891`); suite API **678 pass / 0 fail / 1 skip** ClamAV opcional (`ocs_test_14176_03ae0f1854`). Publish/rollback y template artifact generation/replay aún no tienen este canario; snapshot AC-13/T-24 permanece **143/615**.

### T-24 · publish/rollback y generación de plantilla ante revocación · 1 nov 2026
Se añadieron carreras directas para publicación nueva y replay, rollback y replay de rollback: la capability bloqueada durante la solicitud hace que la revocación gane y no se añadan versiones. También para generación nueva y replay de artefacto de plantilla: revocar `documents.templates.manage` da 403 y no crea/duplica documentos. Suite focal conjunta **65/65**, DB scratch `ocs_test_19670_cb735839f8`; API completa **680 pass / 0 fail / 1 skip opcional ClamAV**, DB scratch `ocs_test_19767_6cbdad5aa8`. Build 105 módulos, CSP/bundle, `git diff --check` y guard Markdown pasan. AC-13/T-24 se mantiene sellado en **143/615**; revisión independiente, QA visual y Gate 2 continúan abiertos.

### T-24 · export job create/cancel y replay bajo revocación · 1 nov 2026
Create, replay, cancel y replay de cancelación en `/v1/exports/claims/jobs` ahora retienen la capability `claims.read` dentro de la transacción y durante la proyección idempotente. El canario revoca esa capability mientras cada acción espera: todas responden 403; no se crea un job, el replay conserva `queued` y la cancelación/replay conserva estado sin cambio. Suite focal **63/63**, scratch `ocs_test_21281_b0d59747e7`; API completa **681/0/1 skip opcional ClamAV**, scratch `ocs_test_21374_899ce78f01`. Build 105 módulos, boundary CSP/bundle, diff check y guard Markdown pasan. Snapshot AC-13/T-24 permanece **143/615**, parcial.

### T-24 · revisión de rutas report/export · 1 nov 2026
Cotejé `/v1/reports/assignees` y `/v1/exports*`: listados y detalle, creación/cancelación en cola, export síncrono, revocación y descarga. La capability `claims.read` se revalida dentro de la transacción; create/cancel/revoke revalidan también sus replays. Las carreras específicas para reportes, parent-claim scope, lectura privada, export replay y export jobs están incluidas en la suite completa **681/0/1 skip**. Esta revisión de rutas no certifica otros módulos ni todas las combinaciones de permisos; AC-13/T-24 permanece parcial **143/615**.

### T-24 · policy extraction apply/replay y claims.write · 1 nov 2026
Apply de extracción de póliza bloquea/revalida `claims.write` antes de mutar un claim, y el replay vuelve a exigirlo cuando la respuesta aplicada incluye un claim. Dos carreras de revocación validan 403, draft sin consumir y sin claim duplicado. Focal **63/63** (`ocs_test_25684_1f413d6ae7`); API completa **681 pass / 0 fail / 1 skip** opcional ClamAV (`ocs_test_26904_6b5a3a5113`); build 105 módulos y boundary CSP/bundle pasan. La matriz global permanece sellada **143/615**, no se marca Gate 2.

### T-24 · capabilities vigentes en Import Center y extracción documental · 2026-11-01
- [x] Import Center ahora revalida dentro de la transacción sus capabilities por operación y aplica los mismos requisitos en replays: crear/decidir/revertir requieren las escrituras base; vistas previas, registros y previews de reversión requieren lectura tenant-scoped. La gestión continúa admin-only y no delegable, de modo que no aplica un escenario realista de revocación concurrente para ese permiso sin alterar el modelo de roles.
- [x] Las proyecciones y acciones de borradores de extracción de documentos de claim revalidan `claims.read`, `documents.read` y la capability de mutación/revisión aplicable, también en el replay. Canarios concurrentes para cada una de las tres capacidades impiden la creación; los replays posteriores a revocar devuelven 403 y conservan el draft.
- [x] Prueba focal de extracción **63/63** en DB loopback aislada `ocs_test_32727_88c545a632`; suite API completa posterior **681 pass / 0 fail / 1 skip** (ClamAV opcional) en DB aislada `ocs_test_32812_bf2780dbe9`. Build **105 módulos** con CSP/bundle guard, sintaxis, `git diff --check` y barrera de Markdown pasan.
- [ ] Esta Wave no incluye QA visual de navegador ni revisión independiente. El snapshot sellado AC-13/T-24 permanece parcial **143/615**; Fase 1/Gate 2 no se cierran. Nada fue publicado ni conectado a cuentas/servicios reales.
- **Siguiente:** continuar la matriz de visibilidad y capability sobre operaciones restantes de import, extracción y asociaciones; registrar cobertura faltante por ruta, luego revisar independientemente y hacer QA en la pestaña OCS ya abierta cuando el puente esté disponible.

### T-24 · revocación de capabilities en asociaciones email/SMS · 2026-11-01
- [x] `/v1/email-matches` y `/v1/phone-matches` mantienen `claims.read` bloqueado dentro de listas y detalles; crear/editar y replay mantienen `claims.read` + `claims.write` antes de proyectar la asociación.
- [x] Regresiones concurrentes: listas/detalles esperan revocación de lectura y responden 403; escrituras nuevas esperan revocación; replays con permisos revocados se niegan y no cambian la asociación. Solo se guardan los IDs demo, relación al claim y versión; el contenido de email/teléfono permanece fuera de estas respuestas.
- [x] Suite focal asociaciones + contratos **63/63**, DB aislada `ocs_test_33660_03d5c50bc0`; API completa **682 pass / 0 fail / 1 skip** opcional ClamAV, scratch `ocs_test_33758_2e5f93cede`. Build **105 módulos**, CSP/bundle boundary, sintaxis, `git diff --check` y guard Markdown pasan.
- [ ] Esta Wave no ejecutó QA visual en navegador ni revisión independiente. AC-13/T-24 sigue **143/615**, parcial/sellado; Fase 1/Gate 2 abiertos.
- **Siguiente:** continuar el inventario de rutas con contenido asociado a claim y verificar capabilities actuales en list/detail/mutate/replay; priorizar asociaciones, email intake y referencias de import. Luego reconciliar cobertura faltante con AC-13 sin modificar el snapshot y revisar por navegador en la pestaña existente cuando el bridge responda.

### T-24 · gates de capability para inbox, aprobaciones e intake email · 2026-11-01
- [x] Inbox de aprobaciones y drafts de intake revalidan permisos actuales durante list/detail, create/update/submit/decision/cancel, apply de client-claim/task y replay. La respuesta de una mutación vuelve a comprobar `approvals.read` después del commit antes de proyectar contenido.
- [x] Canarios verifican revocación concurrente de `approvals.read` sobre list/detail y de `approvals.write` en edición; con permiso revocado, los replays devuelven 403 y no cambian el draft. Contratos estáticos verifican gates de rutas y replay.
- [x] API completa sobre el último código: **683 pass / 0 fail / 1 skip** (ClamAV opcional), DB aislada `ocs_test_35546_4d6d45b877`. Build **105 módulos**, CSP/bundle boundary; sintaxis, diff check y guard Markdown pasan. Import, extracción y asociaciones documentados en las Waves T-24 previas del Live Program local.
- [ ] No se ejecutó QA visual del navegador ni revisión independiente. AC-13/T-24 sigue **143/615**, parcial y sellado; Gate 2/Fase 1 continúan abiertos. Sin conexión a cuentas, servicios externos ni publicación.
- **Siguiente:** terminar el barrido por capabilities de acciones derivadas restantes (aplicaciones de aprobación y outputs de cliente/claim), cotejar cada ruta contra la matriz AC-13 y registrar diferencias. Después, revisión independiente y QA en la pestaña OCS ya abierta cuando el bridge lo permita.


### Evidencia suplementaria T-24 · permisos de proyecciones globales · 2026-11-01
- El barrido encontró un gap en `/v1/documents`: la lista global pedía `documents.read` al inicio pero no bloqueaba la capability durante la consulta. Ahora revalida bajo lock y la regresión Assistant confirma 403 tras revocación.
- Desafíos locales de contacto bloquean `clients.write` al crear/verificar y en replay; el OTP no se retorna en replay. El perfil de agencia ahora bloquea `clients.read`; el canario concurrente cubre perfil de agencia junto a lista/detalle de cliente. El lector de drafts de extracción delega en `claimDocExtractionVisible`, que bloquea capabilities requeridas y permisos específicos de operación; contrato ya existente lo verifica.
- Test focal/contrato **63/63** (`ocs_test_72807_1d33e10500`); API completa final **688 pass / 0 fail / 1 skip opcional ClamAV** (`ocs_test_72891_e2778d70c0`), scratch aislada. Build **105 módulos**, CSP/bundle, sintaxis y diff check pasan; guard confirma que no hay Markdown de desarrollo rastreado.
- Evidencia suplementaria, no auditoría independiente ni cierre de aceptación. AC-13/T-24 canónico permanece **143/615, complete:false**; Gate 2/Fase 1, QA visual y revisión independiente abiertos.
- Siguiente: revisar los outputs y aplicaciones de acciones de aprobación para asegurar capabilities, scope de claim y replays antes de reconciliar otros criterios; no ejecutar servicios externos.

### T-24 · outputs y aplicaciones de aprobación · 2026-11-01
La decisión, aplicación de intake y aplicación de AI internalTask se revisaron: bloquean capabilities de operación, scope de claim, versión y relación; el intake crea expediente solo después de aprobación y apply explícito, mientras AI crea tarea solo tras aprobación y elegibilidad del assignee. Replays vuelven a validar el recurso y no duplican outputs. La clasificación de email materializa solo una asociación local; las acciones externas siguen drafts. Focal API + contrato **67/67** en `ocs_test_73765_7e183e94cc`; el test confirma que aprobar acciones externas no muta claims/tasks/docs/portal requests/inbox. Sin gap reproducible; sin cambio de runtime. Suplemento: AC-13/T-24 sigue **143/615, complete:false**, no cierra revisión independiente, QA visual, staging ni producción.

### Evidencia transversal · revisión de approvals + contratos locales · 2026-11-01
La revisión suplementaria de aplicaciones de aprobación y outputs no encontró ejecución externa ni gap reproducible; API focal/route contract 67/67 en `ocs_test_73765_7e183e94cc`. Contratos UI **712/712**, dominio **120/120**, servidor local HTTP 200. El API completo más reciente sobre el mismo código permanece 688/0/1 ClamAV opcional (`ocs_test_72891_e2778d70c0`). No se ejecutó QA visual: el controlador DevTools no devuelve la lista de páginas existente y permanece en espera; no se creó una pestaña. AC-13/T-24 queda 143/615, complete:false.

### Evidencia suplementaria · aplicaciones/replays de approvals y automatizaciones · 2026-11-01
La suite valida que un replay de cancelación ya completada se deniega después de revocar `approvals.write`, sin modificar la fila cancelada. También valida que una propuesta automatizada queda como aprobación local revisable y su replay se bloquea tras revocar `approvals.write`; el borrador auxiliar se cancela para aislar otros criterios. API completa posterior: 689 pass / 0 fail / 1 skip opcional ClamAV (`ocs_test_76497_0f27e44323`); UI contracts 712/712, dominio 120/120, build 105 módulos y guard de bundle/CSP pasan. Esto es suplemento de evidencia, no modifica el snapshot AC-13/T-24 **143/615, complete:false** ni acredita QA visual, revisión independiente, staging o producción.

### Suplemento local · revisión del diff y matriz de rutas · 1 nov 2026
- Scan local `9c6047c9-b3d5-4e0e-a8bd-b58fae51f60d`: inventario **589/589**, cero candidatos/hallazgos reportables; revisión de código/focused tests, cobertura **parcial**. No hubo runtime de producción, live tenant, IdP, proveedor, storage/scanner real ni base aislada. El reporte sellado advierte referencias de evidencia fuera del scan directory; no interpretar como auditoría independiente.
- `node --test server/test/route-authorization-contract.test.js`: **56/56**. La matriz registra 227 rutas y cubre guards/capabilities, scopes, esquemas, idempotencia y sinks documentales/privados.
- `npm run build`: guard Markdown limpio, 105 módulos y boundary de bundle/CSP aprobados.
- Estos resultados suplementan la evidencia; **no editan el snapshot AC-13/T-24** (143/615, `complete:false`) ni cambian aceptación individual. QA visual y revisión independiente siguen abiertos.


### AC-13 · revalidación local de sinks · 1 nov 2026
`node --test server/test/audit-changes.test.js server/test/error-reporting.test.js server/test/network-egress-inventory.test.js`: **37/37**. Cubiertos shapes exactos JavaScript/PostgreSQL, writers/readers de auditoría, metadata minimizada de errores, sinks de log y límites de egress/assets. Evidencia estática/unitaria; no establece retención legal ni cubre hosting/DBA/producción. Suplementa sin alterar el snapshot AC-13/T-24 **143/615, complete:false**.


### AC-13 · artefacto de inventario sincronizado · 1 nov 2026
El generador encontró y corrigió un desfase documental: el inventario local pasa de **164 tipos / 201 formas** a **165 tipos / 202 formas / 10 columnas** desde el registro ejecutable y migración base actuales. `node --test server/test/audit-changes.test.js`: **29/29**, incluida paridad JS/SQL y cobertura de writers/readers. La clasificación/retención permanece sin aprobación; AC-13/T-24 no cambia de **143/615, complete:false**.

### Addendum local suplementario · 2026-11-02

- Generador del checkout: **171 tipos / 208 formas / 10 columnas**. El handoff previo indica 164/201; esta traza conserva el registro de 165/202. Al no estar preservadas las listas históricas completas, el delta por evento no se atribuye.
- Writers SQL directos y shapes: **30/30**; retention/persistence inventory: **50/50**. Audit permanece append-oriented, no draftable y fuera de cleanup genérico.
- Esta nota es evidencia suplementaria local, no actualiza la puntuación sellada T-24 ni aprueba clasificación/retención. **143/615, `complete:false`**.

### Corte API aislada · 1 nov 2026
`npm run test:api`: **689 pass / 0 fail / 1 skip** (ClamAV oficial opcional), DB efímera `ocs_test_86048_73569907ee`. El runner aisló fixtures, migrations y roles y, al terminar, se verificó que el nombre temporal y roles asociados ya no existían; `ocs_local` no se usó como DB de prueba. `npm run build` transforma **105 módulos** y pasa bundle/CSP/Markdown guards. No sustituye QA visual, producción ni revisión independiente T-24; AC-13 permanece **143/615**.

### Corte automatizado integrado · 1 nov 2026
Sobre el código actual: API **689/0/1** (DB de test aislada; ClamAV oficial omitido opcionalmente), dominio **120/120**, UI contracts **712/712** y build **105 módulos** con boundary CSP/bundle. La DB efímera y roles se eliminaron. UI/domain son contratos automatizados, no QA visual; los criterios por módulo/rol/viewport y la revisión T-24 independiente siguen abiertos.


### Revalidación local AC-13 · 1 nov 2026

- Contratos focales `audit-changes`, `error-reporting`, `network-egress-inventory`, `persistence-inventory` e `idempotency-snapshot-coverage`: **41/41**.
- Suite API actual: **701 pass / 0 fail / 1 skip opcional** (ClamAV) en la DB scratch aislada `ocs_test_32420_15311e40ee`; Domain **132/132**; UI contracts **771/771**; autorización de rutas **56/56**.
- Build: **106 módulos**, guardas CSP/bundle y publication guard aprobados. No se modificó runtime ni la DB demo en esta revalidación.
- No hubo QA visual: el bridge no pudo controlar el tab OCS existente y no se crearon tabs.
- AC-13 permanece parcial; snapshot canónico **143/615 (`complete:false`)** intacto. La evidencia no cierra revisión independiente, Gate 2, Fase 1 ni requisitos productivos.


### AC-13 · cobertura del guard de logs para alias · 1 nov 2026
El detector de `server/test/error-reporting.test.js` inspecciona JS de `server/`, `src/`, `packages/` y `scripts/`, cualquier método `console.*`/`logger.*`, accesos a `.message`/`.stack`, serialización, interpolación y salida directa de alias comunes de excepción, con regresiones multilinea. El barrido del checkout no halló una exposición activa. AC-13 focal **41/41**, Domain **132/132**, UI contracts **771/771**, build **106 módulos** con guards CSP/bundle/Markdown aprobados. Es evidencia del guard y sinks escaneados, no una certificación de todos los outputs: el snapshot sellado **143/615 (`complete:false`)**, QA visual y revisión independiente siguen pendientes.


### AC-13 · validación API sin reflexión de payload · 1 nov 2026
`api.test.js` ahora envía una propiedad canary en una ruta de prueba con `additionalProperties:false`; verifica 400 con detalle constante, sin reflejar clave/valor y sin ejecutar el handler. La suite integral revalida que las excepciones internas solo generen problema genérico, telemetría limitada a request ID/método y un trace ID server-generated; outage DB también retorna detalle fijo. API **701/0/1 skip opcional ClamAV** en scratch aislada `ocs_test_46627_6fc9a789fa`; no se usó la DB demo. Es evidencia de los escenarios probados; no cierra AC-13/T-24 **143/615**, QA visual ni revisión independiente.


### Wave AC-13 · errores de transición no reflejan configuración del tenant · 2026-11-01
- [x] Auditoría de interpolaciones: los mensajes dinámicos restantes usan etiquetas, grupos y campos de catálogos internos/allowlists. La transición de claim era la excepción: reflejaba `missingDocumentTypes`, una clave configurable del workflow tenant.
- [x] El detalle de error ahora es fijo: `Required documents are unavailable or not scan-clean.` La vista de workflow autorizada conserva el listado de requisitos. Regresión API confirma 422, mensaje fijo y ausencia de la clave configurada; no hay cambio de estado ni auditoría de transición.
- [x] Verificación: suite API **701 pass / 0 fail / 1 skip opcional** (702 tests) en scratch `ocs_test_51908_55834eebbc`; el runner confirmó que la DB demo no cambió. Build **106 módulos**, CSP/bundle boundary, guard Markdown y `git diff --check` pasan.
- [x] Sin credenciales/cuentas, proveedores, purga, publicación o escritura en GitHub. Markdown de desarrollo sigue ignorado.
- [ ] QA visual en navegador (Chrome conserva sus dos pestañas actuales; `cua.getTab` agotó 30 s y `chrome_devtools.list_pages` quedó sin respuesta tras 53 s y se canceló; no se abrió ni cerró ninguna pestaña), snapshot AC-13/T-24 sellado **143/615 (`complete:false`)**, revisión independiente, Gate 2 y Fase 1 continúan abiertos.
- **Siguiente:** continuar con los sinks/rutas restantes de AC-13 y recuperar QA visual usando únicamente la ventana y pestañas existentes cuando responda el puente.


### Suplemento AC-13 · inventario de interpolaciones en errores · 2026-11-01
- [x] `error-reporting.test.js` ahora compara las interpolaciones de mensajes de error contra un inventario revisado por archivo. Cualquier mensaje nuevo o alterado requiere revisar su procedencia y registrar una regresión.
- [x] Contrato focal: **6/6**. Build: **106 módulos**, CSP/bundle boundary y guard Markdown aprobados; `git diff --check` limpio. La suite API integral de esta wave permanece en **701/0/1 skip opcional** tras el cambio runtime precedente.
- [ ] Esta guarda es una barrera estática del código fuente; no reemplaza revisión dinámica de todas las respuestas, QA visual ni cierre de AC-13/T-24 **143/615 (`complete:false`)**. Gate 2 y Fase 1 siguen abiertos.


### Suplemento AC-13 · argumentos de error no literales · 2026-11-01
- [x] La revisión estática encontró que los argumentos no literales restantes pertenecen a helpers que reenvían mensajes propios, un `requireObject` cuyo parámetro conserva su default fijo y dos ternarios con detalles 404 cerrados por tipo de entidad. No se encontró entrada directa de request ni texto libre de tenant en esos argumentos.
- [x] `error-reporting.test.js` ahora fija por archivo el inventario de forwarding helpers y elecciones literales revisadas; mensajes nuevos o cambios de procedencia fallan el contrato. Suite focal completa **6/6**; `git diff --check` y guard Markdown pasan.
- [ ] Evidencia estática acotada a invocaciones del constructor y helper `fail`; no cierra análisis dinámico global por rol/ruta ni AC-13/T-24 **143/615 (`complete:false`)**. QA visual, revisión independiente, Gate 2 y Fase 1 permanecen abiertos.
- **Siguiente:** reconciliar respuestas 4xx/5xx por ruta y capability contra su matriz y contratos runtime; después retomar QA visual en la pestaña OCS ya abierta cuando responda el bridge.


### Wave AC-13 · respuestas HTTP y matriz route/capability · 2026-11-01
- [x] Reconcilié mensajes no literales de `problem()`; los restantes son: manejador global con `DomainError`/errores safe, ternarios OIDC con textos constantes, mensajes de outcome desde catálogos cerrados y el título de retención con verbos fijos `view/create/edit/preview`. No encontré texto de request ni valor libre del tenant en títulos/detalles.
- [x] Añadí guarda estática para interpolaciones de títulos/detalles HTTP; solo queda autorizada la plantilla de retención revisada. Contratos de error **7/7**; matriz route/capability + OpenAPI/runtime responses **56/56**; build **106 módulos**, CSP/bundle y guard Markdown aprobados; `git diff --check` limpio.
- [x] La matriz reconciliada contiene **231 rutas de negocio** y calcula el acceso default por rol; esta verificación no sustituye ejecución real de cada error por combinación de datos/rol. No cambié runtime, DB, cuentas, servicios ni publicación.
- [ ] QA visual continúa sin evidencia: Chrome mantiene sus dos pestañas y los bridges `cua.getTab` / `chrome_devtools.list_pages` no respondieron; no se abrieron ni cerraron tabs. AC-13/T-24 sigue en snapshot sellado **143/615 (`complete:false`)**; revisión independiente, Gate 2 y Fase 1 siguen abiertos.
- **Siguiente:** seleccionar del inventario de rutas los outcomes 4xx/409/412/422 sin test runtime específico y cerrar la primera brecha con fixtures sintéticos; después retomar QA en la pestaña OCS existente.


### Wave AC-13 · outcome terminal `not_pending` en registro de claves · 2026-11-01
- [x] Añadí al flujo sintético de dos operadores un segundo intento de decisión después del rechazo terminal, usando la versión vigente. La ruta devuelve 409 y detalle fijo; el registro conserva `rejected`/versión 2 y el historial contiene únicamente `requested` + `rejected`.
- [x] `npm run test:api`: **704 pass / 0 fail / 1 skip opcional ClamAV** (705 tests) en scratch aislada `ocs_test_62006_ddf504e34c`; el runner confirmó que la DB demo no fue usada. Build **106 módulos**, CSP/bundle boundary y Markdown publication guard aprobados; `git diff --check` limpio.
- [x] El cambio solo agrega regresión API; sin runtime, migración, servicios, cuentas, purga o publicación. Documentos de desarrollo siguen locales e ignorados por Git.
- [ ] QA visual permanece sin evidencia por timeout del bridge; Chrome conserva sus dos pestañas actuales. AC-13/T-24 continúa en snapshot sellado **143/615 (`complete:false`)**; revisión independiente, Gate 2 y Fase 1 siguen abiertos.
- **Siguiente:** revisar outcomes 404/409/412/422 de las operaciones globales de registro/revisión/cancelación restantes y cubrir la siguiente rama realmente ausente; luego retomar QA en el tab OCS existente.


### Suplemento AC-13 · registro de claves: missing y replay terminal · 2026-11-01
- [x] Cobertura API verifica 404 fijo para solicitud inexistente, sin reflejar el UUID; reintento de decisión tras rechazo y reintento de cancelación responden 409 sin mutar estado, versión ni historial.
- [x] Suite completa final: **704/0/1 skip opcional**, 705 tests en `ocs_test_68322_a31149f418`; una aserción inválida de la primera corrida fue corregida antes de validar. Build **106 módulos**, guard CSP/bundle y exclusión Markdown aprobados; `git diff --check` limpio.
- [ ] Esto cubre tres outcomes del ciclo de registro de claves, no todo el catálogo de respuestas HTTP ni AC-13/T-24 sellado **143/615 (`complete:false`)**. No hubo QA visual en navegador en esta wave.
- **Siguiente:** auditar outcomes terminales restantes en rutas admin/globales y cubrir el siguiente caso ausente con fixture sintético.


### Wave AC-13 · lifecycle de soporte temporal · 2026-11-01
- [x] API verifica `policy_disabled` 409, `duration_exceeds_policy` 422, `claim_unavailable` 404 e `idempotency_conflict` 409, sin persistir solicitudes fallidas ni duplicar la fila tras conflicto.
- [x] Reintentar revisión después de aprobación y revocación después del cierre devuelven 409; estado/version se conservan.
- [x] Prueba focal: **64/64**; scratch `ocs_test_74575_30d0dd0657`, demo DB intacta. `git diff --check` y Markdown guard aprobados.
- [ ] Evidencia enfocada a una única integración de plataforma, no es el inventario completo AC-13 ni reemplaza QA visual. Snapshot **143/615 (`complete:false`)** y Gate 2 siguen abiertos.

- [x] La actualización de un operador inexistente devuelve 404 genérico y no refleja su UUID; integración de plataforma focal **64/64** en `ocs_test_75788_4caf9ff97c`.
- [ ] Esta evidencia sigue limitada al flujo de plataforma y no cierra AC-13/T-24 completo ni QA visual.

- [x] `identity_unavailable`: reactivar operador sin binding activo retorna 422 sin modificar versión/estado; binding sintético restaurado al cerrar fixture. Focal **64/64** en `ocs_test_77383_8e7491383a`.
- [ ] Cobertura aún centrada en plataforma global; no prueba todos los errores ni sustituye QA visual o cierre AC-13/T-24.
- [x] Crear operador para principal no vinculado devuelve 422 y deja la lista sin ese UUID; focal **64/64** en `ocs_test_77920_842ebc61c1`.
- [x] Activación de grant no aprobado y de grant aprobado ya expirado responden 409; estado/version aprobado se mantiene, y luego la activación dentro de vigencia funciona. Focal **64/64** en `ocs_test_78764_142cf15649`.
- [x] Restore de history de role capabilities con versión inexistente devuelve 404 sin reflejarla ni mutar el policy; focal **64/64** en `ocs_test_79458_486de3184e`.
- [x] Reusar clave de restore exitoso con otra versión/path da 409; policy/version y conteo de audit siguen iguales. Focal **64/64** en `ocs_test_80575_a750f881f8`.
- [x] Restore de access policy con clave ya usada para otra versión devuelve 409; scopes/version/auditoría sin cambios. Focal **64/64** en `ocs_test_81435_fd4935c06e`.
- [x] Restore de access policy hacia una versión ausente devuelve 404 fijo, sin reflejar la versión ni mutar policy/auditoría. Focal **64/64** en `ocs_test_82272_d5ecb75901`.
- [x] Restore de support-access policy hacia una versión histórica ausente devuelve 404 fijo y conserva política/auditoría. Focal **64/64** en `ocs_test_83442_8fce3abd86`.
- [x] Restore de email-attachment policy a versión ausente responde 404 no reflectante sin mutar policy/auditoría. Focal **64/64** en `ocs_test_85439_7f162c981c`.
- [x] Claim relationship restore con history ID inexistente devuelve 404 no reflectante sin mutar claim/auditoría; prueba integrada policyholder portal **64/64** en `ocs_test_86177_e9408abb08`.
- [x] Membership label restore y adjuster license restore con snapshot inexistente devuelven 404 no reflectante sin mutación/auditoría. Focal **65/65** en `ocs_test_88255_4ff1cb77d4`.
- [x] Restore de welcome template y AI policy con snapshot ausente devuelve 404 fijo sin mutar configuración/auditoría. API focal **65/65** en `ocs_test_89047_683d459b74`.
- [x] Inventario de nueve rutas restore: todas cuentan con regresión de snapshot inexistente 404/no-reflection/no-mutation/no-audit; evidencia por focales consignadas en el Live Program local.
- [x] Registro global de clave de contacto: el 409 por reuso idempotente con payload distinto mantiene la solicitud requested/v1 y no agrega evento. Focal **64/64** en `ocs_test_93184_df65d69238`.
- [x] Guard last-manager responde 409 manteniendo status/capabilities/version y sin evento adicional; OIDC/global admin focal **64/64** en `ocs_test_96738_7f762b99e3`.
- [x] Support-grant self-review devuelve 403 y preserva requested/v1 sin evento; fixture requester se restaura; focal **64/64** en `ocs_test_99930_62f428d746`.
- [x] Segunda revisión de support grant ya aprobado devuelve 409 y mantiene approved/v2 y el número de eventos. Focal **64/64** en `ocs_test_3079_6ba51f879a`.
- [x] Activación de support grant aprobado pero expirado devuelve 409 y mantiene grant/event stream sin cambios; vigencia de fixture se restaura y activation normal sigue pasando. Focal **64/64** en `ocs_test_5204_3f00bd89a4`.
- [x] Cancelación de contact-key request vencida devuelve 410 fijo y transiciona a expired/v2 con único evento de expiración. Focal **64/64** en `ocs_test_16567_7c453a1e70`; se reutilizó fixture existente para respetar rate limit.
- [x] `POST /v1/platform/operators` para un principal ya registrado retorna 409 sin reflejar cambios a operator/event stream; focal **64/64** en `ocs_test_19293_0cdc66e5fe`.
- [x] Platform operator duplicate create conserva registro/audit en 409; support grant repeated revoke no agrega evento; key-request cancel expirado retorna 410 con único evento terminal. Focal **64/64** `ocs_test_21225_b480f2c1f7`.
- [x] Review y revoke de support grant inexistente producen 404 no reflectante (UUID desconocido omitido del body). Integración focal **64/64** en `ocs_test_23207_d5090e8fb4`.
- [x] Platform support-grant activate/revoke: ID ausente da 404 no reflectante; ETag obsoleto da 412 sin cambio de estado/version/eventos. Focal **64/64** `ocs_test_24583_765a68bb3c`.
- [x] Support grant denial permitido: termina en denied/v2 sin aprobación/activación/expiry; second review no revierte y agrega cero eventos. Focal **64/64** `ocs_test_25179_36dade8796`.
- [x] Policy drift entre request/review: aprobación bajo policy deshabilitada retorna 409, preserva requested/v1 y solo el evento requested; fixture restaura policy en finally. Focal **64/64** `ocs_test_27150_a49948bd34`.
- [x] Agency support-grant stale review: 412 fijo, grant approved/v2 y eventos invariantes. Focal **64/64** `ocs_test_29266_cf31694624`.
- [x] Support-grant requester revoke: denied grant devuelve 409 sin mutación/event; camino permitido registra requested→approved→active→revoked en versiones/eventos 1–4. Focal **64/64** `ocs_test_31291_787a724d6f`.
- [x] Support request revalida capability en el SQL guard después del preHandler: retirada intermedia responde 403 fijo y no persiste grant; el fixture restaura capabilities. Focal **64/64** `ocs_test_34771_83a8053922`.
- [x] Revoke de capability entre preHandler/SQL en support activate y requester revoke produce 403, preserva state/version/event; tras restaurar, lifecycle normal termina revoked/v4. Focal **64/64** `ocs_test_35873_1d680a7c8a`.
- [x] Sin membresía admin activa, agency support-grant review/revoke fallan con 401 antes de mutar; estado, versión y eventos permanecen intactos y el fixture se restaura. API focal **64/64** scratch `ocs_test_37524_31985e9412`.
- [x] El worker periódico de retención de exports ahora exige runtime local y DB QA seleccionada antes de crear el pool; rechaza `ocs_local` por defecto y production. Export-retention **10/10**. Esto no evalúa holds ni autoriza production.
- [x] CLI real de retención falla antes de abrir pool si falta QA explícita (`OCS_QA_DATABASE_REQUIRED`); suite API focal/OIDC **64/64** scratch `ocs_test_44919_1823afdec3`; sin DB demo modificada.

### Suplemento AC-13 · respuesta del stream OIDC · 2 nov 2026

`exchangeOidcAuthorizationCode` ahora convierte fallas inesperadas al leer el stream HTTP de respuesta a `OidcTokenError('invalid_token_response')`; conserva los códigos tipados previstos, sin trasladar `message` ni `cause` del proveedor. Pruebas sintéticas de auth service/token verifier/token exchange **12/12**; API integrada **762 total / 761 aprobadas / 0 fallidas / 1 omitida opcional** (ClamAV); build 106 módulos + CSP/bundle aprobados. No se conectó issuer, proveedor ni credencial real. Este suplemento no cambia el snapshot AC-13/T-24 sellado **143/615, `complete:false`**, no constituye revisión independiente y no cierra Gate 2/Fase 1. QA visual de navegador sigue pendiente.

### Suplemento AC-19 · throttle compartido por credencial · 2 nov 2026

El login de portal mantiene el límite por IP y ahora aplica además un contador por agencia + método + claim/contact normalizado (ZIP y apellido no se pueden usar para rotar el bucket). La prueba API integrada recorrió dos instancias Fastify y direcciones sintéticas, verificó 429 al intento 11, independencia de otra credencial y persistencia solo del digest HMAC. API completa **763 total / 762 aprobadas / 0 fallidas / 1 omitida opcional** (ClamAV); dominio **137/137**; build **106 módulos** + guard CSP/bundle aprobado. Focal final **72/72** tras el ajuste de fail-closed al alcanzar capacidad local. No se conectó servicio ni cuenta. AC-19 continúa parcial: entrega de verificación, recovery, abuso avanzado y aceptación productiva siguen pendientes; el portal sigue en 503 fuera de desarrollo local. El snapshot AC-13/T-24 queda sellado **143/615, `complete:false`** y Gate 2/Fase 1 siguen abiertos.

### Suplemento AC-14 · descarga de export cross-tenant · 2 nov 2026

Una regresión integrada crea un artefacto CSV sintético `ready` para agencia B y consulta su contenido como agencia A. La respuesta queda indistinguible de un UUID inexistente (404 y mismos encabezados/cuerpo tras normalizar el request ID); estado, autor y storage key del artefacto B permanecen intactos y el intento denegado no agrega auditoría a B. Fixture eliminado en `finally`. Focal **72/72**; suite API **764 total / 763 aprobadas / 0 fallidas / 1 omitida opcional** (ClamAV), en PostgreSQL loopback scratch. AC-14 sigue parcial: quedan otras subrutas y exportaciones. No modifica snapshot AC-13/T-24 **143/615, `complete:false`**, ni cierra Gate 2/Fase 1.

### Suplemento AC-14 · jobs de export cross-tenant · 2 nov 2026

Un job queued sintético de otra agencia no se puede enumerar, consultar ni cancelar: la lista propia lo omite y las respuestas de detalle/cancelación son 404 indistinguibles de IDs inexistentes tras normalizar el request ID. Estado, creador y membresía quedan intactos; no se agrega auditoría al tenant extranjero ni snapshot idempotente a la agencia solicitante; fixture eliminado en `finally`. API focal **72/72** y completa **765 total / 764 aprobadas / 0 fallidas / 1 omitida opcional** (ClamAV), en DB loopback scratch. AC-14 continúa parcial; AC-13/T-24 sigue **143/615, `complete:false`**; Gate 2/Fase 1 no cerrados.

### Suplemento AC-14 · lista y revocación de export cross-tenant · 2 nov 2026

Artefacto CSV sintético ready de agencia B queda fuera de `/v1/exports` para agencia A. La revocación con el ID extranjero responde igual a un ID aleatorio desconocido (404 y respuesta normalizada); metadata ready/creador/storage key, auditoría de B e idempotencia de A no cambian. No se lee el blob y el fixture se limpia en `finally`. Focal API **72/72**; suite completa **766 total / 765 aprobadas / 0 fallidas / 1 omitida opcional** (ClamAV), PostgreSQL loopback scratch. AC-14 sigue parcial; AC-13/T-24 **143/615, `complete:false`**; Gate 2/Fase 1 continúan abiertos.


### Crosswalk AC-14 · rutas de export de claims · 2 nov 2026

Inventario cotejado con `server/app.js`: `GET /v1/exports`, `POST /v1/exports/claims`, `DELETE /v1/exports/:exportId`, `GET /v1/exports/:exportId/content`, y creación/lista/detalle/cancelación de `claim_export_jobs`. La cobertura actual combina T-38–T-40 para tenant extranjero, más tests existentes para artefactos/jobs ante revocación de `claims.read` y Support/JIT exact-claim. Suite API tras T-40 **766/765/0/1** (total/pass/fail/optional ClamAV skip). Esta evidencia no mide ni demuestra igualdad temporal; AC-14 sigue parcial para otras familias, canales laterales y revisión independiente.

### Suplemento AC-14 · publicación de workflow cross-tenant · 2 nov 2026

El endpoint `POST /v1/agency/workflow-drafts/:draftId/publish` compara un draft de agencia B y un UUID inexistente: ambos responden 404 equivalentes (tipo, campos de problema normalizados y longitud). El draft de B queda `draft/v1` y no se agrega auditoría extranjera. Focal API **72/72**, suite **766 total / 765 aprobadas / 0 fallidas / 1 omitida opcional** (ClamAV), PostgreSQL scratch. Otras rutas y familias AC-14, enumeración, medición temporal y revisión independiente siguen pendientes.

### Suplemento AC-14 · enumeración y publicación de workflow drafts · 2 nov 2026

Con draft sintético en agencia B, la lista de drafts de A omite su ID. El contraste foreign-vs-unknown ahora incluye GET/PATCH/preview/publish: respuestas 404 equivalentes; la publicación no cambia `draft/v1` ni genera auditoría extranjera. Cobertura existente confirma retirar `workflows.publish` deshabilita preview autorizado y publicación (403). API focal **72/72**, completa **766 total / 765 aprobadas / 0 fallidas / 1 omitida opcional**, DB scratch. No cierra AC-14: otras rutas/familias y evaluación temporal siguen pendientes.

### Suplemento AC-14 · enumeración de document templates · 2 nov 2026

Al existir template draft sintético en agencia B, `GET /v1/agency/document-template-drafts` de agencia A no revela su ID. T-44 complementa GET/PATCH/preview/generate-demo-pdf foreign-vs-unknown ya ejercitados; `documents.templates.manage` revocado ya tiene prueba integrada para bloquear reads/writes/replay. API focal **72/72**, completa **766 total / 765 pass / 0 fail / 1 skip opcional** en PostgreSQL scratch. AC-14 sigue parcial para otras rutas/familias, temporalidad y revisión independiente.

### Suplemento AC-14 · approval request list y lifecycle cross-tenant · 2 nov 2026

Propuesta sintética de agencia B queda fuera de la lista de agencia A. GET/PATCH/submit/decision/cancel comparan un ID extranjero con referencia inexistente y responden 404 equivalente. La proposal permanece `draft/v1`, sin cambios de auditoría más allá de su creación. API focal **72/72**, suite **766 total / 765 aprobadas / 0 fallidas / 1 omitida opcional** (ClamAV), DB scratch. Falta revisar endpoints específicos de apply y otras familias/canales laterales; AC-14 no se cierra.

### Suplemento AC-14 · apply de approval cross-tenant · 2 nov 2026

Los endpoints `/v1/approvals/:id/apply-client-claim-intake` y `/apply-internal-task` comparan approval extranjero con desconocido y devuelven 404 equivalente antes de aplicar. Conteos tenant A de clients/claims/tasks no cambian; proposal de B permanece `draft/v1` y conserva solo la auditoría de creación. API focal **72/72**, completa **766 total / 765 aprobadas / 0 fallidas / 1 omitida opcional** (ClamAV), PostgreSQL scratch. AC-14 permanece parcial para otras rutas y límites temporales.

### Suplemento AC-14 · lista de import batches · 2 nov 2026

Un batch draft sintético de agencia B no aparece en `/v1/import-center/batches?status=draft` de agencia A. GET/reversal-preview/submit/cancel/decision/reverse comparan batch extranjero vs desconocido; `/v1/import-center/records` ya tenía prueba de lineage foreign-vs-unknown que entrega la misma página vacía. Batch B conserva draft/v1/items y no recibe auditoría por sondas cross-tenant. API focal **72/72**, suite **766 total / 765 pass / 0 fail / 1 skip opcional**, DB scratch. AC-14 sigue parcial.

### Suplemento AC-14 · workflow version list y rollback cross-tenant · 2 nov 2026

El listado de versiones publicadas del tenant A no enumera el workflow de B. Un admin A que intenta rollback con el ID de B recibe el mismo 404 que para un UUID desconocido (tipo de contenido, problema normalizado y longitud iguales). Versiones y auditoría B permanecen invariantes. El test existente valida rollback permitido, snapshot inmutable, idempotencia y claims ya fijados. Suite API completa 766 total / 765 aprobadas / 0 fallidas / 1 omitida opcional (ClamAV), sobre DB scratch. AC-14 sigue parcial: otras familias, canales temporales y revisión independiente pendientes.

### Suplemento AC-15 · aislamiento cross-tenant del espejo contable · 2 nov 2026

Se inserta una fila sintética de fuente en tenant B. La lista de conciliación de A no la enumera y devuelve resumen vacío para su referencia. Un PUT de anotación contra esa fila y un UUID desconocido responde con 404 equivalente en content-type, problema y longitud. Snapshot B, anotaciones y auditoría quedan sin cambios; fixture borrado en `finally`. Cobertura focal 72/72 y suite API 766/765/0/1 sobre DB scratch. La fuente sigue de solo lectura y no existe conector real a Sheets; AC-15 continúa parcial y no se acredita staging.

### Suplemento AC-14 · reglas de automatización cross-tenant · 2 nov 2026

La lista de borradores de agencia A no enumera una regla sintética de B. GET/PATCH/dry-run y creación de proposal desde regla extranjera devuelven 404 equivalente al UUID desconocido (content-type, problema normalizado y longitud). No se altera la regla ni se crean runs, approvals o auditoría extranjera; fixture eliminado en `finally`. Suite focal 72/72; API completa 767 total / 766 pass / 0 fail / 1 skip opcional sobre DB scratch. AC-14 sigue parcial en otras familias y evaluación temporal.

### Suplemento AC-14 · tickets de soporte cross-tenant · 2 nov 2026

Un ticket de soporte sintético asociado a claim del tenant B queda fuera del listado del tenant A. GET y PATCH con ID extranjero producen la misma respuesta 404 que un UUID desconocido tras normalizar `traceId` (incluye content-type y longitud). El registro extranjero permanece en status/version/texto originales y las sondas no añaden eventos de auditoría. Fixture, auditoría e idempotencia se eliminan en `finally`. API focal **72/72**; suite completa **780 total / 779 pass / 0 fail / 1 skip opcional** (ClamAV), en PostgreSQL loopback scratch. AC-14 continúa parcial: faltan otras rutas, revisión independiente y análisis temporal.

### Suplemento AC-14 · historial de relaciones de claims cross-tenant · 2 nov 2026

El historial sintético de una relación email→claim del tenant B no se revela a un actor A: el feed de claim ajeno da el mismo 404 normalizado que un claim desconocido. Restaurar el ID real de historia extranjera y un ID de historia ausente sobre el claim extranjero responde igual; la fila histórica B no cambia. Fixture borrada en `finally`. API focal **72/72**; suite completa **781 total / 780 pass / 0 fail / 1 skip opcional** (ClamAV), DB loopback scratch. AC-14 sigue parcial para otras familias y análisis temporal.

### Suplemento AC-14 · decisión de revisión de entrega portal · 2 nov 2026

La decisión sobre una intención portal `review_required` sintética de agencia B se compara con UUID desconocido desde agencia A: ambas producen 404 equivalentes tras quitar `traceId` (problema, content-type y longitud). Status, failure code, contador de intentos y receipt B permanecen iguales; no se genera evento de revisión ni se llama a proveedor. Focal **72/72**; API completa **782 total / 781 pass / 0 fail / 1 skip opcional** (ClamAV), PostgreSQL loopback scratch. Intent y eventos se limpian; metadata de key sintética permanece retirada solo en la DB efímera. AC-14 sigue parcial y no se midió tiempo de respuesta.

### Suplemento AC-14 · CRUD de borradores de plantillas documentales cross-tenant · 2 nov 2026

Con `documents.templates.manage` concedido explícitamente al rol adjuster del tenant B, lectura, edición y vista previa de un borrador sintético perteneciente al tenant A devuelven la misma respuesta 404 que un UUID inexistente tras normalizar `traceId`. La lista de B no incluye el borrador; contenido, estado, versión y auditoría de A permanecen invariantes. La prueba focal API **72/72** y la suite completa **812 total / 811 pass / 0 fail / 1 skip opcional** (ClamAV) pasaron en PostgreSQL loopback scratch. Se conserva el caso existente para generación de PDF. AC-14 continúa parcial; quedan otras familias, subrutas, revisión independiente y análisis temporal. AC-13/T-24 no cambia: **143/615, `complete:false`**.

### Suplemento AC-14 · lectura y revisión de borradores de extracción de póliza cross-tenant · 2 nov 2026

Con permisos sintéticos explícitos de lectura/revisión en tenant B, GET y decisión POST sobre un borrador de extracción del tenant A responden 404 igual que UUID desconocido, con mismo content-type y longitud normalizada. B lista cero drafts de A. Candidatos, status, versión, accepted fields, reviewer/note/timestamps y auditoría del origen permanecen invariantes; las dos sondas no dejan registros de idempotencia en B. Prueba focal API **72/72**; suite completa **812 total / 811 pass / 0 fail / 1 skip opcional** (ClamAV), DB PostgreSQL loopback efímera. Se restauran capacidades temporales de B en `finally`. AC-14 sigue parcial; AC-13/T-24 sigue sellado **143/615, `complete:false`**.

### Suplemento AC-14 · drafts de extracción documental de claims cross-tenant · 2 nov 2026

El tenant B recibe 404 equivalente a referencia inexistente al enumerar el claim A o resolver, someter y revisar un draft de extracción de A, incluso con capabilities sintéticas explícitas `claims.read`, `documents.read`, `documents.extract` y `documents.review_extraction`. Respuestas de lectura/acción comparan contenido normalizado, tipo y longitud; estado/candidatos/reviewer/auditoría del origen no cambian y no se persisten claves de idempotencia denegadas. La prueba focal API **72/72** y completa **812 total / 811 pass / 0 fail / 1 skip opcional** (ClamAV), DB loopback scratch. Se restauran capabilities en `finally`. AC-14 sigue parcial; AC-13/T-24 permanece **143/615, `complete:false`**.

### Suplemento AC-14 · drafts locales de comunicación cross-tenant · 2 nov 2026

Una aprobación sintética de email en draft del tenant A no se puede leer, editar ni someter desde B con `approvals.read/write`; cada endpoint devuelve 404 equivalente a UUID desconocido tras normalizar `traceId` (también mismo content-type y longitud). La búsqueda/lista de B no enumera la fila de A. Status, versión, resumen, claim, preview y auditoría de A quedan invariantes; no se guardan resultados idempotentes denegados en B. Prueba focal API **72/72**; suite completa **812 total / 811 pass / 0 fail / 1 skip opcional** (ClamAV), PostgreSQL QA loopback efímera. Las capabilities temporales se revierten en `finally`. No se envía email/SMS ni se toca el proveedor.

### Suplemento AC-14 · aplicación de intake unmatched cross-tenant y delegación de revisión · 2 nov 2026

Se detectó y corrigió una inconsistencia del esquema: `approvals.decide` ya existía en el contrato de autorización, pero faltaba en el `CHECK` de `agency_role_capabilities`, lo que hacía imposible delegar la aprobación a un rol. La migración 147 permite asignarla explícitamente y no altera defaults. Con capabilities sintéticas completas, aplicar un intake aprobado de A desde B devuelve 404 equivalente a UUID desconocido; no crea cliente ni welcome draft, no cambia status/version/claim/source audit y no guarda outcome idempotente. Prueba focal API **72/72**; suite completa **812 total / 811 pass / 0 fail / 1 skip opcional** (ClamAV), PostgreSQL loopback QA efímera.

### Suplemento AC-14 · link de asociación de email con claim extranjero · 2 nov 2026

Un actor A intenta asociar una fuente de inbox sintética a un claim B y a un UUID inexistente. Ambas operaciones devuelven 404 equivalente tras normalizar `traceId`, con igual content-type/longitud. La relación original email→claim A permanece intacta, el historial relacional no suma filas y no se guarda outcome idempotente para los intentos rechazados. Prueba focal API **72/72**; completa **812 total / 811 pass / 0 fail / 1 skip opcional** (ClamAV) sobre PostgreSQL loopback efímera. No se lee ni se envía contenido de correo; AC-14 sigue parcial y AC-13/T-24 conserva **143/615, `complete:false`**.

### Suplemento AC-14 · link phone/SMS sintético con claim extranjero · 2 nov 2026

Un vínculo de llamada/mensaje sintético del tenant A hacia un claim de B se compara con UUID inexistente. Ambas respuestas son 404 equivalentes por cuerpo normalizado, content-type y longitud. El vínculo A permanece sin cambios, no se agrega relationship history ni outcome idempotente. Focal API **72/72**; completa **812 total / 811 pass / 0 fail / 1 skip opcional** (ClamAV), DB loopback efímera. No se consultó historial externo ni se marcó/enviò llamada o SMS. AC-14 sigue parcial; AC-13/T-24 conserva **143/615 (`complete:false`)**.

### Suplemento AC-14 · cola y replay de decisiones de entrega portal · 2 nov 2026

Una intención de entrega de A se excluye de la cola de revisión de B. POST decisión sobre intención extranjera y UUID inexistente, incluidos retries con la misma key, devuelven 404 equivalentes tras normalizar traceId, con igual content-type/longitud. No se persiste idempotencia, evento de revisión, receipt ni nuevo intento; el outbox permanece `review_required` con un único intento. Prueba focal **72/72**; API completa **812 total / 811 pass / 0 fail / 1 skip opcional** (ClamAV), PostgreSQL de loopback efímera. No se llamó a proveedor.

### Suplemento AC-13 · descargas, exportaciones, configuración y automatizaciones · 2 nov 2026

- **Descargas:** el recorrido de fuente confirma que los documentos del portal exigen sesión policyholder verificada, vínculo claim/document explícito, visibilidad/publicación y scan limpio; el download del personal exige `documents.read`, capacidad vigente, scope del claim, hash/tamaño verificados y auditoría. Las rutas usan `private, no-store`, `nosniff` y filename sanitizado. La descarga de claim export requiere `claims.read`, revalida alcance de cada claim, expiración/revocación y auditoría antes de enviar bytes. El PDF de preview de plantilla declara valores sintéticos fijos; los artefactos de claim empiezan internos/en cuarentena.
- **Exportación:** `server/exports/claims-csv.test.js` y suite export **29/29** prueban allowlist de columnas no sensibles, escape de fórmulas, límites de tamaño/filas y outputs de estado acotados. La API registra descarga y usa el adapter privado tenant-scoped.
- **Configuración, documentos y automation:** la API completa vuelve a confirmar que cada respuesta exitosa declara schema, cada schema JSON documentado coincide con Fastify, objetos están cerrados o usan mapas tipados, SQL no usa `SELECT *`, y proyecciones runtime de configuración/roles/miembros/custom fields/documentos tienen límites y scope. Auditoría focal **38/38** cubre exact shapes; nombres, contenido y PII se excluyen de eventos de workflow/automation/template.
- **Revalidación integrada:** `npm run test:api` **814 PASS / 0 FAIL / 1 skip** ClamAV opcional en `ocs_test_94997_6033a683f7`; `npm run test:exports` **29/29**; `audit-changes`, `error-reporting` y `domain-error-reflection` **38/38**. Runner indica que la DB demo no se usó. Sin llamadas externas.
- **Estado AC:** esta evidencia aumenta la cobertura local dirigida de las familias citadas, pero no demuestra clasificación exhaustiva de todo endpoint/job/log/export, telemetría del hosting, egreso en staging, permisos de DBA/operador ni retención productiva. AC-13 sigue **Parcial**; no se alteró el snapshot independiente T-24 (**143/615, `complete:false`**).

### Suplemento AC-13 · soporte JIT, export exacto y documentos fuera de policy intake · 2 nov 2026

- `support-read-routes.js` usa rutas exactas: un grant JIT sin membership admite claim/summary/activity/documents de un claim UUID y listas de asociación filtradas por ese claim; no admite lista agency-wide de exports ni descarga de export como membershipless. El export desde personal miembro exige un único `claimId`; el background export job no es admisible en este scope.
- La regresión API de Support JIT afirma export de una fila y `appliedFilters.claimId` exacto, deniega export sin filtro, job en background y otro claim; al revocar el grant, las lecturas de claim, actividad y bytes descargados dejan de funcionar. Acceso a documentos requiere capability separada; mortgage y clasificación restricted conservan sus reglas propias.
- `claims-csv.test.js` ya coloca canarios sintéticos `email`, teléfono, número de póliza, cuenta hipotecaria y lender en la entrada y confirma que ninguna columna/canario se serializa. La lista permitida de ocho columnas permanece explícita.
- Revalidación focal `support-read-routes.test.js` + `support-access-outcome-contract.test.js`: **4/4**; el recorrido integrado de API del corte T-215 incluye estos flujos y pasó **814/814** más un skip opcional ClamAV.
- Sin defecto reproducible en este slice. AC-13 sigue **Parcial**: falta la revisión completa de clasificación/sinks/retención y aprobación de T-24; esta evidencia local no es auditoría independiente ni staging.

### Suplemento AC-13 · access events API minimizados · 2 nov 2026

- Cada respuesta HTTP puede producir `api.response_completed` con solo correlación server-generated, método allowlisted, status 100–599 y duración finita acotada; el esquema reconstruido no admite URL, query, actor, tenant, claim, body ni error.
- El sink stdout es local al proceso productivo. El runtime local no escribe eventos por defecto; tests pueden inyectar un sink. Las excepciones/rechazos de sinks no modifican una respuesta ya completada.
- Las pruebas incluyen canarios sintéticos en body/error y verifican 500/503 correlacionados; también validan la allowlist, rangos y aislamiento de fallos del reporter. Error reporting **10/10**, API completa **816 pass / 0 fail / 1 skip opcional ClamAV**, build **108 módulos** y guard de Markdown sin archivos rastreados.
- El primer pase de API presentó dos fallos en assertions de auditoría de 403/404; la corrida focal posterior fue **74/74** y la completa **816/816 pass**, sin fallo repetido. La prueba se ejecutó contra PostgreSQL scratch de loopback; DB demo sin uso.
- Evidencia de proceso local únicamente. No configura ni prueba agregación, monitoreo/alertas, acceso a logs de hosting/DBA o retención productiva. AC-13 sigue **Parcial** y T-24 conserva **143/615 (`complete:false`)**; no se modifica su snapshot.

### Suplemento AC-13 · cobertura de eventos en límites HTTP · 2 nov 2026

- La prueba API cubre respuestas 200 de `/livez` y `/healthz`, 403, 404 oculto de autorización y 404 de ruta. Cada respuesta emite una sola entrada minimizada con el conjunto exacto de cinco claves; los eventos contienen correlation IDs UUID generados por el servidor y duración acotada.
- El 403 incluye `x-request-id` falso, no reflectido ni usado como correlation ID. El 403 con sink async rechazado conserva su respuesta. Las respuestas problem correlacionan su `traceId`; los probes 200 no se modifican para exponerlo.
- Corte focal **74/74**; suite integrada **817 pass / 0 fail / 1 skip opcional ClamAV** sobre DB scratch loopback. No se usa la demo DB ni servicios externos.
- Esta prueba no demuestra recepción, ACL, retención o alertas del hosting. AC-13 sigue **Parcial** y T-24 conserva **143/615 (`complete:false`)**; sin cambio del snapshot.

### Suplemento AC-13 · códigos de error y salida API/workers · 2 nov 2026

- Los status de workers productivos pasan por enums/status allowlisted y descartan tenant/job/error fields del payload. Los errores de inicio productivo usan mensajes fijos sin stack/excepción.
- El pool DB productivo antes aceptaba cualquier string de cinco caracteres alfanuméricos; ahora `safeOperationalErrorCode` reduce valores no revisados a `unknown`. La regresión cubre un canario `A1B2C` además de errores con mensaje sensible.
- La composición Docker disponible es local y solo define PostgreSQL loopback. No hay evidencia local de logging driver productivo, colector, ACL, rotación, retención ni alertas; ninguna infraestructura externa fue contactada.
- Revalidación integrada **817 pass / 0 fail / 1 skip opcional ClamAV**, más build **108 módulos**, guard Markdown y bundle/CSP PASS. AC-13 sigue **Parcial** y T-24 conserva **143/615 (`complete:false`)**.

### Suplemento Gate 2 · configuración versus composición productiva · 2 nov 2026

- En el entorno actual, el preflight productivo nombra **17 variables ausentes** y no imprime valores. El static runtime registry está vacío; por eso `check:production-composition` mantiene la API desactivada.
- Un test nuevo invoca ambos preflights en procesos separados con configuración sintética completa: el chequeo local de sintaxis pasa sin contactar DB/IdP/storage; la composición vacía continúa fallando cerrado y no filtra URL, client ID ni referencias sintéticas.
- `check:ci-workflow` PASS: CI solo lectura, no deployment; Pages permanece manual y separada. No se editaron workflows ni se publicó.
- Test de config focal **6/6**; API integrada **818 pass / 0 fail / 1 skip opcional ClamAV**. Esto solo valida guards de código; no verifica infraestructura ni credenciales reales. Gate 2/Fase 1 siguen abiertos.

### Suplemento Gate 2 · registries de workers productivos · 2 nov 2026

- `check:scanner-worker-config`, `check:policy-extraction-worker-config` y `check:claim-export-worker-config` responden fail-closed: no se abrió factory/infraestructura. Los tres registries permanecen vacíos.
- El suite de runtime/selector/preflight/formateo de scanner, extracción y export pasa **16/16**; cubre canarios de campos privados y evita que un selector cruce a otro worker.
- Esto verifica guardrails de código y composición vacía, no disponibilidad/configuración real del proveedor, workload identity, firmas, storage, presupuestos, cifrado ni retención. Gate 2/Fase 1 abiertos; T-24 **143/615 (`complete:false`)**.

### Suplemento intake de póliza · prefill local de candidatos sintéticos · 2 nov 2026

- El botón dinámico `Precargar ejemplo sintético` llena los campos existentes del draft editor con 16 candidatos ficticios completos y metadata confidence/página. `validatePolicyExtractionCandidates` valida la fixture; la ruta de guardado sigue siendo la API local versionada para extracción manual y aprobación humana.
- El copy visible impide confundir simulación con IA: los valores no salen del PDF, no se leyeron bytes ni se llamó a modelo. No se activa OCR ni provider.
- Fixture/prefill **3/3**, UI contracts **821/821**, API journey+policy extraction focal **73/73**, build/CSP PASS. QA de navegador sigue sin poder ejecutarse: el bridge CUA no selecciona la pestaña y DevTools agotó timeout; no se crearon pestañas.
- El worker/proveedor productivo sigue cerrado. Esto valida la demo local del flujo, no extracción real ni Gate 2. AC-13 parcial; T-24 **143/615 (`complete:false`)**.

### Suplemento portal cliente · etiquetas del login demo · 2 nov 2026

- Los dos métodos `claim + ZIP` y `email/teléfono + ZIP + apellido` conservan sus campos/API, y las etiquetas visibles del flujo están en español: número de claim, código postal, teléfono y apellido. El estado sin acceso productivo también es explícito en español.
- Contrato estático de UI añadido y probado junto a la lógica de credenciales/step-up: **7/7**; API enfocada de sesión, step-up y límites **74/74**; contratos UI **823/823**; build **109 módulos** y bundle/CSP PASS.
- No es verificación de navegador: el bridge no permitió seleccionar la pestaña existente. No se afirma validación visual ni responsiva. La autenticación real/IdP no está configurada; no se conectó ningún servicio. Gate 2/Fase 1 abiertos.

### Suplemento portal cliente · logout sin confirmación del API · 2 nov 2026

- Si `POST /v1/auth/portal/logout` falla o no se confirma, OCS limpia claims/solicitudes locales, oculta el workspace autenticado y ofrece únicamente reintentar cierre. No permite login ni cambio de rol hasta completar la revocación; el aviso aclara el resultado desconocido del servidor.
- Descargas de documentos con respuesta 401/403 también pasan por redacción antes de leer el `Blob`; queda cubierto que un byte denegado no se consume ni se descarga.
- El contrato de UI cubre redacción/reintento; el API integrado existente cubre paso único, creación de sesión, logout/cookie revocada y lectura denegada posterior. Portal/rutas focales **273/273**, API **74/74**, UI **825/825**, build **109 módulos** y bundle/CSP PASS.
- Esta verificación es código/tests; browser bridge no dio acceso, por lo que interacción y responsive visibles quedan pendientes. No implica autenticación productiva ni confirmación de revocación fuera de la respuesta del API local.

### Suplemento portal cliente · bytes de documentos denegados · 2 nov 2026

- El helper `completePortalDocumentDownload` no llama `response.blob()` ni `download` para 401/403; primero invoca la redacción de claims. La respuesta 200 sí consume/descarga el blob; otros errores se propagan sin leer bytes.
- Comportamiento unitario del helper cubre los tres casos. Portal/rutas focal **275/275**, UI **827/827**, build **110 módulos** y bundle/CSP PASS. Browser QA sigue sin evidencia porque CUA no selecciona la pestaña existente.
- Evidencia de helper/UI, no de navegador ni transporte/hosting productivo. No se conecta ningún servicio. AC-13/T-24 **143/615 (`complete:false`)** no cambia.

### Suplemento Fase 5 · catálogo inicial de automatizaciones · 2 nov 2026

- Cuatro plantillas de eventos ya soportados abren el editor como drafts editables; el acceso está tras `automations.manage` y el save conserva la escritura tenant-scoped existente.
- Prueba contra parser y `dryRunAutomationRule` real confirma match de evento ficticio con `preview_only` y `externalEffect:none`. Actions externas no salen: tareas son propuestas y comunicaciones requieren revisión humana.
- API reglas **72/72**, dominio **137/137**, focal UI **272/272**, contracts **831/831**, build **111 módulos** y guards PASS. La pestaña browser no se pudo controlar; no hay evidencia visual/responsive.
- Esto cierra la presencia inicial del catálogo, no toda la aceptación: versiones API y rollback, tiempos/exclusiones de fase, scheduler real y salida de proveedores siguen sin implementación. No cambia Gate 2 ni AC-13/T-24 **143/615 (`complete:false`)**.

### Automatizaciones · historial y recuperación de revisión · T-227

- Los snapshots son inmutables y RLS tenant-scoped; `ocs_app` carece de UPDATE/DELETE. El historial requiere `automations.manage`.
- Crear/editar agregan una revisión. Rollback usa revisión esperada + If-Match + idempotencia, emite audit y crea la próxima revisión como `draft`, incluso si el snapshot origen era active.
- Regresión API confirma orden de versiones, snapshot restaurado, version incrementada, replay sin duplicado, ETag obsoleto 412, aislamiento/capacidad y RLS/grants. Runtime y UI visual quedan limitados a evidence/tests hasta browser bridge.

### Automatizaciones · exclusión de varias fases · T-228

- Regla puede expresar `toStage not_in [closed, litigation]`; parser y API aceptan únicamente una lista entre 1–10 valores y el dominio compara contra el evento del trigger autorizado.
- Dry-run sintético y API verifican evento `review` coincidente versus `closed` excluido. La propuesta permanece preview-only. Esta condición no promete una verificación diferida del estado actual; sin scheduler no cubre intervalos, inactivity o transición posterior a la evaluación.

### Suplementos AC-14 · rutas de portal, calendario, checklist y bytes de documento · 2 nov 2026

- `POST /v1/claims/:claimId/portal-requests/:requestId/schedule`: solicitud B bajo claim A válido vs request ausente produce 404 equivalente; no crea calendar event, no cambia solicitud B ni persiste audit/idempotencia.
- Calendario: feed A excluye evento B; GET/PATCH/DELETE del ID B se igualan a ID ausente; title/status/version y audit de B permanecen intactos; no hay replay en A.
- Checklist: GET/PATCH/POST de task/item B se comparan con task desconocida; cuerpo/status/content-type/longitud equivalentes y el ítem/audit/idempotencia permanecen invariantes.
- Mitigación: create por partner desde claim extranjero y update del inbox A sobre request B se comparan con recursos ausentes; no se crea/cambia solicitud, audit o idempotencia.
- Descarga de bytes: desde claim A válido, document ID de B clean/internal/available vs ID ausente. Ambas dan 404 equivalente; el lector de storage privado no se llama, no se emiten bytes ni audit exitoso, y la fila B permanece intacta.
- API focal por wave **74/74** (portal, RLS/calendario/checklist, mitigación staff y documento); DBs scratch loopback, la demo no seleccionada. Build/CSP/bundle se verificó en T-245; waves posteriores solo alteraron pruebas y documentos locales.
- AC-14 sigue parcial: sin análisis temporal, review independiente ni staging. No hubo QA visual en T-249 (`browser.user is unavailable`); no se crearon tabs ni se conectaron proveedores. AC-13/T-24 permanece sellado **143/615, `complete:false`**; Gate 2/Fase 1 abiertos.

### Suplemento AC-14 · historial y liberación de hold de retención · 2 nov 2026

- Se añadió un hold activo sintético de tenant B. La lista del tenant A no lo enumera; GET de eventos y PATCH de liberación para el ID B son indistinguibles de un UUID desconocido por status, content-type, problema normalizado y longitud.
- La metadata de B (status, versión, referencia y creador) y el evento `created` quedan invariantes. No se agregan eventos de liberación, audit records ni outcomes idempotentes en A.
- API focal **74/74 PASS**; caso nuevo junto a pruebas de create/release y locks de retención **77/77 PASS** en DB scratch loopback. La DB demo no se seleccionó; sin servicios externos.
- Esto cubre rutas API de hold, no los drafts de política asociados ni la efectividad temporal en storage/backup. AC-14/AC-13 siguen parciales; T-24 **143/615 (`complete:false`)**. No equivale a revisión independiente ni staging.

### Suplemento AC-14 · acciones de borrador de política de retención · 2 nov 2026

- Un draft sintético `document_blob` de tenant B se omite en la lista del tenant A. PATCH update, GET approval, GET preview y POST approve desde A se comparan con UUID inexistente por status, content-type, cuerpo de problema normalizado y longitud.
- Datos, versión, status y actores del draft B quedan intactos. No se crea aprobación, evento de auditoría ni outcome idempotente por las denegaciones.
- API focal **74/74 PASS**; combinado con los recorridos de aprobación/preview `document_blob`, holds/RLS y locks de retención **80/80 PASS** en PostgreSQL scratch de loopback.
- Cubre estos endpoints API, no aprobación humana real, preview productivo o staging. AC-14/AC-13 siguen parciales; T-24 conserva **143/615 (`complete:false`)**.

### Suplemento AC-14 · historial y acciones hijas de licencia · 2 nov 2026

- Para un membership válido de A, GET history, PATCH update y POST restore con license ID perteneciente a B se comparan con un ID inexistente. Los pares son 404 equivalentes por content-type, problema sin traceId y longitud.
- La lista de licencias de A excluye la licencia B; fila e historial de B quedan intactos. No se crea auditoría en B ni outcome de idempotencia en A.
- Ciclo de vida existente + regresión nueva: **75/75 PASS** en DB scratch loopback. Cobertura local de API; no demuestra canales temporales, staging ni la revisión independiente requerida para cerrar AC-14.

### Suplemento AC-14 · review/revoke de grants temporales de soporte · 2 nov 2026

- Se creó un grant `requested` de tenant B con datos sintéticos. La lista de grants de A lo omite; PATCH review y revoke del ID B se igualan a un ID desconocido en status, content-type, problema sin traceId y longitud.
- Status, versión, decisión y capacidades de B permanecen intactos; no se agregan eventos ni auditoría. El fixture se limpia al finalizar.
- Regresión focal **74/74 PASS** en PostgreSQL scratch loopback. Cobertura API local; no demuestra canales temporales, revisión independiente ni staging.

### Suplemento AC-14 · alcance del solicitante de soporte de plataforma · 2 nov 2026

- Una sesión de operador no enumera un grant solicitado por otro principal aunque pertenezca a una agencia que el operador puede asistir. Activate y revoke de ese grant se comparan con IDs inexistentes: respuestas 404 equivalentes por content-type, problema normalizado y longitud.
- La verificación respeta el modelo global de plataforma: el scope se limita al requester de la sesión, no a una agencia fija. Grant, eventos y auditoría permanecen intactos; el fixture se elimina.
- Flujo OIDC sintético focal **74/74 PASS** en PostgreSQL scratch. Cobertura local de lista/activate/revoke; no sustituye análisis temporal, revisión independiente ni staging.

### Suplemento AC-14 · historial, actualización y restore-label de membresías · 2 nov 2026

- Membership B frente a UUID desconocido se compara en GET history, PATCH membership y POST restore-label; las respuestas son 404 equivalentes por content-type, problema sin traceId y longitud.
- Estado e historial de B permanecen intactos y no hay outcomes idempotentes por solicitudes denegadas en A.
- Prueba de ciclo de membresía **74/74 PASS** en PostgreSQL scratch. `npm run build` con 111 módulos y CSP/bundle boundary PASS; el guard confirma que los `.md` de desarrollo no están rastreados.

### Suplemento AC-14 · acciones programadas de automatización · 2 nov 2026

- El feed de otro tenant no expone metadata del action de A. GET eventos devuelve página vacía igual a un ID desconocido; POST cancel del action extranjero y de un ID desconocido se iguala por 404, content-type, problema sin traceId y longitud.
- Status/updated_at y el conteo de eventos del action permanecen intactos ante la cancelación extranjera. El flujo conserva las verificaciones existentes de fencing y desactivación de reglas antes de crear approval drafts.
- Prueba API focal **74/74 PASS** en PostgreSQL scratch. Local, sin revisión independiente, staging ni análisis temporal completo.

### Suplemento AC-14 · custom-field backfill draft · 2 nov 2026

- Un admin/campo/backfill sintéticos de tenant B se prueban contra el actor admin A. Lista A lo omite; GET detail, submit, decision y cancel extranjeros se comparan con UUID inexistente por 404, content-type, problema normalizado y longitud.
- Status/version/valor staged de B permanecen intactos; no se crea auditoría adicional ni replay idempotente. Se limpia el fixture completo.
- Regresión nueva junto al ciclo de revisión de backfills **75/75 PASS** en PostgreSQL scratch. Verificación local de API; sin staging ni revisión independiente.


### Suplemento AC-14 · IDs de exportación con timestamp serializado · 2 nov 2026

- Dos claims sintéticos autorizados con timestamps de microsegundos distintos dentro del mismo milisegundo serializado y UUIDs en orden inverso completan el export con dos filas. La finalización ordena canónicamente ambos conjuntos de IDs, evitando un falso `permission_changed`; una diferencia real de pertenencia mantiene la denegación.
- Regresión focal **74/74 PASS**; API/DB completa **833 PASS / 0 FAIL / 1 SKIP opcional** (ClamAV ausente), DB scratch loopback; build 111 módulos y boundary aprobado.
- Confirma este caso específico de consistencia del worker; no cierra AC-14 ni cubre revisión independiente, staging, browser QA o todo el inventario cross-tenant. AC-13/T-24 sigue parcial (**143/615, `complete:false`**).


### Suplemento AC-14 · concurrencia de leases de automatización y revocación · 2 nov 2026

- Se habilitaron cuatro conexiones independientes en el pool del test runner y se lanzaron simultáneamente cuatro leases para tres actions sintéticos due. Resultado: tres leases no nulos, tres IDs diferentes y una respuesta vacía.
- Después del lease, suspender al creador cancela sin draft; reactivar y revocar `automations.manage` cancela los demás leases al terminar. Ningún approval draft es creado. API focal **74/74 PASS**; suite API/DB **833 PASS, 0 FAIL, 1 SKIP opcional** en scratch.
- Esta evidencia cubre contención entre sesiones concurrentes; no es estrés prolongado, proceso/instancia independiente, staging ni revisión independiente. T-229/gate operativo abiertos; T-24 **143/615 (`complete:false`)**.


### Suplemento AC-14 · proyección de assignees para reportes · 2 nov 2026

- `/v1/reports/assignees` con actor `adjuster-b` devuelve la etiqueta sintética Riley Quinn asociada al claim visible del tenant B y excluye tanto la membership como la etiqueta Jordan Rivera de tenant A. El caso existente de admin/adjuster/assistant dentro de A sigue pasando.
- Regresión focal **74/74 PASS**; API/DB **833 PASS / 0 FAIL / 1 SKIP opcional**; build 111 módulos y boundary aprobado; scratch loopback y DB demo intacta.
- Cubre la proyección de assignees en este endpoint y estos roles; no cierra AC-14 ni prueba todas las familias de reporte, exportación, cursores cross-agency, canales temporales, staging o revisión independiente. T-24 sigue **143/615 (`complete:false`)**.


### Suplemento AC-14 · cursor del espejo financiero ligado a tenant · 2 nov 2026

- La fila sintética de tenant B solo aparece en la lectura financiera de B, después de conceder temporalmente `finance.read` al rol adjuster B en el fixture. El resultado de B no enumera el source row sintético de A.
- Cursor firmado de A, mismo endpoint y filtros, reutilizado por B se rechaza con 400 por contexto incompatible; el permiso de B vuelve a su estado original y la fila fuente de solo lectura no se altera.
- API focal **74/74 PASS** y suite API/DB **833 PASS / 0 FAIL / 1 SKIP opcional**; base scratch, build 111 módulos, bundle boundary y guardas Markdown pasan.
- Cubre este cursor del espejo financiero, no todas las listas, reportes o exports ni equivalencia temporal; AC-14/AC-13 no se cierra y T-24 sigue **143/615 (`complete:false`)**.


### Suplemento AC-14 · cursores cross-agency de tareas y claims · 2 nov 2026

- La continuación del cursor firmado de `/v1/tasks/assignees` generado por A se rechaza con **400** al enviarlo desde B; no cambia registros ni agrega auditoría en B.
- El cursor de `/v1/claims` también se rechaza con **400** al reproducirlo desde B conservando filtro y límite; la prueba comprueba ausencia de auditoría en la agencia receptora.
- Los dos casos usan fixtures y actores sintéticos; focales **74/74 PASS** cada una. API/DB completa conjunta **834 total / 833 PASS / 0 FAIL / 1 SKIP opcional** en `ocs_test_79092_2196997531`; DB demo intacta. Build **111 módulos**, bundle/CSP y guard Markdown aprobados; **0 `.md` rastreados**.
- Evidencia limitada a estas rutas y al efecto de auditoría observable; no demuestra todo el inventario, side-channels temporales, staging, revisión independiente ni QA visual. AC-14/AC-13 permanecen parciales; Gate 2/Fase 1 abiertos; T-24 **143/615 (`complete:false`)**.


### Suplemento Gate 2 · inventario de preparación productiva · 2 nov 2026

- `npm run check:release-readiness` devuelve `blocked` sin intentar conexiones externas. Seis checks internos no pasan: configuración de aplicación, composición estática y composición de los workers scanner, extracción de pólizas, exportación de claims y backup.
- Siete gates externos permanecen `not_verified`: paridad de esquema, proveedor de identidad, custodia de secretos, storage privado, ensayo de backup/restore, operaciones/monitoreo y autorización humana de release. El registry de producción vacío y la exigencia de adaptadores son intencionales; esta evidencia no permite reemplazarlos con configuración demo.
- El scan encontró 69 llamadas a `decodeBoundCursor` en rutas; es un conteo estático y no acredita cobertura individual de las rutas. AC-14 sigue parcial.
- Sin conexiones/credenciales reales ni cambios a publicación. Gate 2/Fase 1/producción siguen abiertos; T-24 **143/615 (`complete:false`)**.


### Suplemento AC-19 · frontera de entrega step-up · 2 nov 2026

- Los adapters Gmail/Vonage admiten `portal_step_up`, y el worker procesa intents cifrados con receipts acotados y revisión manual para ambigüedad: tests de envelope, outcome, providers y worker **26/26 PASS** con transporte fake.
- El endpoint de login productivo permanece 503. El flujo portal no tiene producer de outbox provider-mode ni unión transaccional entre el challenge hash y la entrega; no se puede habilitar con un envío directo sin arriesgar estados inconsistentes.
- Falta construir intent cifrado + challenge en una sola transacción y exigir estado `delivered` al completar step-up. La selección del canal para el método claim+ZIP requiere una preferencia de producto; no hubo respuesta en este corte.
- Evidencia local y sintética, sin tráfico externo. AC-19 sigue parcial; no confirma proveedores reales, staging, MFA del IdP o aceptación del usuario.

### Evidencia adicional AC-19 · producer provider-mode transaccional · 2 nov 2026

La migración 284 y `enqueuePortalStepUpProviderDelivery` implementan una primitiva de encolado provider que verifica fingerprint/estado de contacto y key activa, cifra el destino/cuerpo, y crea outbox intent + challenge vinculados atómicamente. API scratch **834 PASS / 0 FAIL / 1 SKIP opcional**; test focal provider enqueue **74/74**; notificaciones **51/51**. No se envió nada. AC-19 sigue parcial: login de producción continúa en 503 hasta construir registro inicial de clave con revisión independiente, selección de canal, composición/preflight del worker y receipt efectivo `delivered`; no demuestra proveedor ni identidad de producción.


### Evidencia adicional AC-19 · registro inicial de clave con revisión independiente · 2 nov 2026

Migración 285 y las tres rutas `key-registrations` ofrecen solicitud, lectura y decisión Admin para la primera clave de entrega tenant. El compromiso SHA-256 se calcula desde la versión activa del keyring inyectado y no se persiste ni devuelve en respuestas; un segundo Admin debe aprobar, y la activación/decisión es atómica. Rechazo, cambio de material, replays, usuario sin rol y clave ya existente cubiertos. API scratch **835 PASS / 0 FAIL / 1 SKIP opcional**; dominio **143**, UI **837**, notificaciones **51**, retención/rutas **71**; build 111 módulos y bundle boundary PASS. Sin browser QA, cuentas o servicios reales. AC-19 sigue parcial: ruta productiva Portal 503; falta UI Admin, canal explícito, worker composition y receipt delivered. T-24 **143/615 (`complete:false`)**, Fase 1/Gate 2 abiertos.


### Suplemento AC-19 · pantalla Admin para alta inicial de clave · 2 nov 2026

- El lifecycle existente ahora presenta alta inicial mediante `keyId` configurado, estados/loading/error/vacío y decisión explícitamente confirmada por un Admin distinto. No ofrece campo de clave ni permite pegar secreto; tras guardar invalida y recarga la bandeja, y tras decidir actualiza inventario e historial.
- La UI incluye controles que cambian la identidad Admin de demo, manejo de respuesta obsoleta `412`, idempotencia, labels mobile y presentación sin scroll horizontal interno. Prueba enfocada **4/4 PASS**; `npm run test:ui-contracts` **841/841 PASS**; build **111 módulos**, CSP/bundle boundary y guarda de Markdown PASS.
- No se hizo QA visual de navegador en esta pasada: la conexión de Chrome DevTools no respondió y se agotó el tiempo. Sin conexiones/cuentas/servicios ni envío; no se modificó GitHub Pages.
- AC-19 permanece parcial; login productivo 503 hasta canal elegido y verificado, composición/health preflight de worker/provider y receipt `delivered`. Fase 1/Gate 2 siguen abiertos; T-24 **143/615 (`complete:false`)**, sin recalcular.


### Suplemento AC-19 · canal explícito para el segundo paso Portal · 2 nov 2026

- Las dos variantes del login requieren `deliveryChannel=email|sms` y la respuesta local identifica la elección; el API lo registra en el intent local enlazado al challenge. La UI ofrece un select sin valor predeterminado y etiqueta email/SMS como simulado. La respuesta/código no implica envío: `externalServices=false` y no hay proveedor invocado.
- API/DB scratch **836 total / 835 PASS / 0 FAIL / 1 SKIP opcional**; focal Portal **74/74 PASS**; test de preparación productiva **3/3 PASS** tras adaptar el body válido. Dominio **143/143**, UI contracts **842/842**, notificaciones fake **51/51**; build 111 módulos, CSP/bundle boundary y guard de publicación PASS.
- Chrome DevTools no respondió y por eso no se afirma QA visual en esta wave. Sin cuentas, credenciales reales, mensajes ni cambios a publicación. AC-19 sigue parcial; login productivo 503; la elección aún no comprueba contacto verificado ni receipt real. Worker/provider composition y autenticación durable siguen pendientes. T-24 **143/615 (`complete:false`)**, sin recálculo.


### Evidencia adicional AC-19 · preflight de worker Portal · 2 nov 2026

- `portal-delivery` ya es un selector reconocido por runtime, configuración y Release Readiness. Su registry estático no contiene factories; aun con selector sintético, assert/preflight rechaza la resolución, no inicializa infraestructura y sanitiza los valores de entorno.
- Focal runtime/preflight/release **11/11 PASS**; notificaciones fake **51/51 PASS**; `check:release-readiness` mantiene `worker.portal-delivery=blocked`, estado global `blocked` y `externalConnectionsAttempted=false`.
- Evidencia local de gate, no de operación/health de Gmail o Vonage. No se levantan leases ni se envían mensajes. AC-19 parcial; login productivo permanece 503; T-24 **143/615 (`complete:false`)**, Fase 1/Gate 2 abiertos.


### Evidencia adicional AC-19 · OAuth Gmail y JWT de Vonage · 2 nov 2026

- Gmail refresca access tokens en un módulo con endpoint fijo e inyección obligatoria; un refresh token rotado se rechaza si no puede persistirse. Revocación invalida cache y aborta intercambio activo. Vonage firma JWT RS256 de aplicación de 60 segundos; adapters reciben autenticación por inyección.
- Notificaciones **68/68 PASS**, incluidos tests fake OAuth/JWT, adapters y worker. Inventario egress **17/17 PASS** confirma el endpoint OAuth permitido y que API/composición siguen sin importar los adapters.
- Google documenta refresh tokens para operación offline persistente y revocabilidad; Vonage Messages admite JWT y Basic y recomienda JWT para mayoría de producción. No hay consent, secret store o auth durable integrada; sin llamadas externas. AC-19 parcial y Portal 503.


### Evidencia adicional AC-19 · carga de referencias secretas tenant-scoped · 2 nov 2026

- El loader inyectado exige la agencia/proveedor exactos, referencias lógicas tenant/provider, status activo y cada secret version ID esperado; propósitos son allowlist por proveedor. Los buffers originales se borran después de copiar y los copiados se borran en `clear`, fallo, revocación o timeout, incluidos valores tardíos.
- Resolver focal **7/7 PASS**; notificaciones **68/68 PASS**; inventario egress **17/17 PASS**; build **111 módulos** y bundle boundary PASS.
- Repositorio y secret store usados en pruebas son fake. Falta persistir refs, RLS, doble control de ciclo de vida y adapter autorizado de custodia. No hay credenciales, consentimiento o servicio real. Worker bloqueado, login Portal producción 503, AC-19 parcial.

### Evidencia AC-19 · ciclo Admin de referencias opacas Gmail/Vonage · T276 · 2 nov 2026

Migración 286 y API tenant-bound permiten registrar referencias lógicas versionadas y metadata pública, revisar por un Admin distinto, rechazar, rotar o revocar. La credencial aprobada queda `awaiting_verification`; no hay activación ni acceso de lectura directa de las tablas por `ocs_app` o el worker. Responses/idempotency snapshots omiten referencias; eventos son append-only y minimizados. API/DB scratch **836 PASS / 0 FAIL / 1 SKIP opcional**; inventarios route/OpenAPI/persistencia **72/72**; notificaciones **68/68**; dominio **143/143**; UI contracts **842/842**; build 111 módulos + CSP/bundle boundary PASS. Release Readiness permanece bloqueado, `externalConnectionsAttempted=false`; no hay secretos/cuentas reales, browser QA, staging o deploy. AC-19 sigue parcial; Portal productivo 503, T-24 **143/615 (`complete:false`)**, sin recálculo.


### Evidencia AC-19 · pantalla Admin de referencias · T277 · 2 nov 2026

- La pantalla tenant-scoped de Integraciones usa API T276 para listar/paginar y proponer connect/rotate/revoke solo con metadata y refs sintéticas. No expone inputs de secretos; segundo Admin revisa con confirmación y ETag. El permiso `approvals.read` controla las lecturas; al perderlo, una respuesta tardía queda invalidada y el panel elimina la cola visible.
- Prueba focal **4/4 PASS**, UI contracts **846/846 PASS**, build 112 módulos, CSP/bundle boundary, guard Markdown y diff check PASS. No se hizo QA de navegador: DevTools quedó sin responder y el adapter CUA de la pestaña existente reportó `browser.user is unavailable`; no se abrió otra pestaña.
- Release Readiness sigue bloqueado con `externalConnectionsAttempted=false`; worker Portal `blocked`, credenciales/custodia no verificadas, Portal productivo 503. No hubo cuentas, secretos, llamadas, mensajes ni deploy. AC-19 sigue parcial; T-24 **143/615 (`complete:false`)**, sin recálculo.


### Evidencia AC-19 · preflight de versión de secreto sin activación · T278 · 2 nov 2026

- El loader de delivery acepta solo `active`; una función de preflight distinta acepta `awaiting_verification`, limita candidate lookup al tenant/proveedor, verifica propósito y versión fijada, y pasa buffers al probe inyectado bajo timeout/AbortSignal. La copia y el buffer origen se limpian en éxito, fallo o timeout; error/result se minimiza. `activationPermitted` permanece `false` y no se persiste estado.
- Loader/preflight **14/14 PASS**, notificaciones **75/75 PASS**, egress **6/6 PASS**, UI contracts **846/846 PASS**, build 112 módulos y bundle boundary PASS. Repo/secret provider/probe fake. No se conectó servicio, no se ejecutó migración ni hubo browser QA.
- Release Readiness sigue `blocked`, `externalConnectionsAttempted=false`, worker Portal bloqueado; Portal productivo conserva 503. AC-19 parcial, T-24 **143/615 (`complete:false`)**, sin recálculo; Fase 1/Gate 2 abiertos.


### Evidencia AC-19 · persistencia de verificación y transición worker-only · T279 · 2 nov 2026

- La migración 287 guarda únicamente tenant, proveedor, versión de credencial, row-version previa/nueva, resultado, cantidad de versiones comprobadas, actor worker fijo y timestamps. La función de transición está separada de Admin/API, valida identidad worker activa, frescura y versión actual; solo `verified` activa. Fallo queda en `awaiting_verification`. Replay exacto idempotente; datos contradictorios y fence obsoleto fallan. El Admin ve el lifecycle resultante mediante una función allowlisted.
- API scratch **836 PASS / 0 FAIL / 1 SKIP opcional** (837 pruebas totales); contratos de ruta/persistencia/egress **77/77**; notificaciones **80/80**, dominio **143/143**, UI **846/846**. Build 112 módulos/CSP boundary PASS. Sin navegador, cuentas, secrets reales o tráfico externo; `externalConnectionsAttempted=false`. AC-19 sigue parcial: no hay worker/composition registrada, credential resolver DB, secret custody real, delivery receipt ni login Portal productivo (503). T-24 permanece **143/615 (`complete:false`)**, sin recálculo.


### Evidencia AC-19 · lookup DB de referencias Portal para worker · T280 · 2 nov 2026

La migración 288 ofrece solo un lookup `SECURITY DEFINER` tenant-bound para `ocs_portal_delivery_worker`, con identidad activa y provider/status allowlist; los roles app y worker no leen directamente la tabla. La proyección contiene metadata pública y refs opacas; para preflight incluye fence `credentialRowVersion`. API/DB scratch: **837 PASS / 0 FAIL / 1 SKIP opcional** (838 total), incluido cross-tenant denial y resolver→secret fake→preflight→ledger; notificaciones **85/85**, dominio **143/143**, UI **846/846**, contratos egress/rutas/persistencia **78/78**, build 112/CSP PASS. Sin browser, custodia real o conexión externa; Release Readiness sigue `blocked`, `externalConnectionsAttempted=false`; composición vacía y Portal productivo 503. AC-19 parcial; T-24 143/615 (`complete:false`), no recalculado.


### Evidencia AC-19 · orquestación de verificación Portal · T281 · 2 nov 2026

El worker one-shot une DB resolver→secret loader→probe inyectado→ledger worker-only, con timeout/cancel, UUID idempotente, deduplicación, caché temporal acotada de solo evidencia minimizada ante incertidumbre, y rechazo cross-tenant/provider para replays. Al cancelar o expirar no repite el probe durante replay del mismo ID; el SQL permanece la autoridad final de idempotencia y optimistic fence. API/DB scratch **837 PASS / 0 FAIL / 1 SKIP opcional** (838 total); notificaciones **92/92**, dominio **143/143**, UI **846/846**, egress/ruta/persistencia **78/78**, build 112/CSP PASS. No hay scheduler/factory; sin secretos reales, browser QA, Gmail/Vonage o egress. Release Readiness `blocked`, `externalConnectionsAttempted=false`; AC-19 parcial, Portal producción 503; T-24 143/615 (`complete:false`) sin recálculo.


### Evidencia AC-19 · cola durable de verificaciones de credencial · T282 · 2 nov 2026

Migración 289 crea job/ledger tenant-scoped sin metadata de provider ni secretos. Aprobación/rotación y fallo insertan jobs por row-version; lease `SKIP LOCKED`, expiry/reclaim, attempts limit, row-version stale, completion por evidencia y replay idempotente. Roles app/worker no leen directamente las tablas; solo RPC worker-only. API/DB scratch **838 PASS / 0 FAIL / 1 SKIP** (839 total); notificaciones **96/96**, dominio **143/143**, UI **846/846**, egress/ruta/persistencia **79/79**, build 112/CSP PASS. Sin scheduler/composition ni provider real; release readiness blocked y `externalConnectionsAttempted=false`; no hubo browser QA. AC-19 parcial, Portal prod 503, T-24 143/615 (`complete:false`), no recalculado. Próximo gate T283: atomicidad de job lease y record, incluido expiry fence para evitar finish tardío.


### Evidencia AC-19 · registro de evidencia sujeto al lease activo · T283 · 2 nov 2026

La migración 290 revoca la transición directa antigua al rol worker y añade un RPC queue-aware. Ese RPC bloquea el job y, antes de tocar la credencial, compara identidad activa, tenant, provider, credential version/row-version, verification ID y token, además de verificar que la expiración siga vigente después de obtener el lock. La mutación de credencial y el ledger quedan en la misma transacción. Un ciclo de lease reconcilia evidencia persistida si se perdió la respuesta de completion, sin probe duplicado. El worker de cola usa solo preflight inyectado y permanece sin composición de producción. API/DB scratch **838 PASS / 0 FAIL / 1 SKIP** (839 total), test focal con carrera/lease expirado 74/74, notificaciones 99/99, dominio 143/143, UI 846/846, contratos 132/132 y build 112/CSP boundary PASS. Release readiness bloqueado, `externalConnectionsAttempted=false`; no hubo cuentas reales, egress, navegador o deploy. AC-19 parcial; Portal producción 503; T-24 143/615 (`complete:false`) sin recalcular. Próximo riesgo: limitar el número total de probes fallidos que atraviesan row-versions nuevas.


### Evidencia AC-19 · límite de reintentos consecutivos de verificación · T284 · 2 nov 2026

La migración 291 limita a cinco los resultados fallidos consecutivos de preflight para una credencial; los incrementos quedan atómicos con la evidencia y el quinto fallo produce un job terminal no leasable. Verificación exitosa, revocación o aprobación de una nueva versión reinicia el streak. Admin solo recibe contador y estado de agotamiento, sin metadata de secretos. API scratch **838 PASS / 0 FAIL / 1 SKIP opcional** (839 total), notificaciones **99/99**, dominio **143/143**, UI **846/846**, contratos enfocados **138/138**, build **112 módulos** y guards PASS. Release Readiness bloqueado con `externalConnectionsAttempted=false`; worker/scheduler y providers siguen apagados. AC-19 parcial; Portal producción 503; T-24 143/615 (`complete:false`) sin recálculo, Fase 1/Gate 2 abiertos.


### Evidencia AC-19 · historial Admin minimizado de verificación · T285 · 2 nov 2026

Migration 292 añade un lector SQL tenant-bound de keyset pagination. Solo el API Admin activo puede ejecutar la proyección; las tablas continúan sin SELECT directo por `ocs_app` ni worker. Se expone proveedor, resultado/código allowlisted, row-versions y fechas, sin versiones lógicas de credencial, referencias/valores, conteo de secret refs, identidad worker ni errores de adapter. UI con filtro, cursores, estados de carga/error/vacío/retry y limpieza al perder actor/capacidad. API scratch **838 PASS / 0 FAIL / 1 SKIP opcional** (839 total); notificaciones **99/99**, dominio **143/143**, UI **846/846**, contratos **138/138**, build **112 módulos**. La tabla es append-only y se clasifica como `audit_event`; no se definió duración legal ni se implementó purga. Release Readiness sigue bloqueado, sin egress; AC-19 parcial, Portal prod 503, T-24 143/615 (`complete:false`), Gate 2/Fase 1 abiertos.


### Evidencia AC-19 · exclusión de purge genérico para evidencia de verificación · T286 · 2 nov 2026

Persistencia **18/18 PASS** verifica que `portal_provider_credential_verification_events` permanece clasificado como `audit_event`, con RLS FORCE, trigger inmutable, sin privilegio de lectura directa para `ocs_app`/worker y sin `DELETE`/`TRUNCATE` en migrations. La clase `audit_event` no es draftable y exige revisión manual de lineage; no se inventó plazo ni se habilitó limpieza. API completa **839 PASS / 0 FAIL / 1 SKIP opcional** (840 total), notificaciones 99, dominio 143, UI 846, contratos 139, build 112 módulos. Release Readiness bloqueado y sin conexiones; AC-19 parcial, Portal prod 503, T-24 143/615 (`complete:false`), Fase 1/Gate 2 abiertos.


### Evidencia AC-19 · revocación de membresía durante consulta de historial · T287 · 2 nov 2026

Un lector de historial iniciado mientras el registro Admin está bloqueado por una transición concurrente no devuelve antes de resolver la membresía. Cuando la suspensión committea, el lector retorna 403 sin metadatos; la fixture recupera el estado original en `finally`. API focal 74/74 y completa **840 PASS / 0 FAIL / 1 SKIP opcional** (841 total); contratos 139, notificaciones 99, dominio 143, UI 846 y build 112 módulos. No se conectó servicio; Release Readiness bloqueado y sin egress. AC-19 parcial, Portal prod 503, T-24 143/615 (`complete:false`), Fase 1/Gate 2 abiertos.


### Evidencia AC-19 · disclosure de retención no configurada · T288 · 2 nov 2026

La UI Admin presenta en español e inglés que la retención productiva no está configurada y que el ledger demo se conserva append-only sin purga automática ni plazo legal. No expone acción de borrado. UI contracts **846/846**, build **112 módulos**, CSP/bundle, guard de Markdown y `git diff --check` PASS. No se realizó browser QA ni hubo egress, staging o deploy. Release Readiness permanece bloqueado; Portal prod 503, T-24 143/615 (`complete:false`), Gate 2/Fase 1 abiertos.


### Evidencia AC-19 · lease Portal no adquirido tras shutdown y carrera de cancelación · T289 · 2 nov 2026

El queue worker devuelve `stopped` sin adquirir lease cuando la señal ya estaba abortada. Si la cancelación llega mientras se adquiere el lease, no se ejecuta preflight, no se registra evidencia ni se completa el job; se conserva el fence y la recuperación queda a cargo de la expiración del lease. Notificaciones **101/101**, API **840 PASS / 0 FAIL / 1 SKIP opcional** (841 total), dominio **143/143**, UI **846/846**, contratos **139/139**, build **112 módulos**. Readiness bloqueado y sin egress; no hubo browser QA o deploy.


### Evidencia AC-19 · rechazo del token anterior tras reclaim del lease · T290 · 2 nov 2026

API scratch expira el lease, reclama una generación nueva y confirma que completar con el token y `verificationId` exactos del lease anterior falla con conflicto. La mutación de evidencia con ese token también se rechaza; credencial y ledger no cambian. API **840 PASS / 0 FAIL / 1 SKIP opcional** (841 total), build **112 módulos** y bundle/CSP PASS. Sin egress, browser QA, staging o deploy.


### Evidencia AC-19 · reconciliación de evidencia tras ACK perdido · T291 · 2 nov 2026

Prueba API scratch: el repositorio confirma evidencia, el proceso pierde el ACK antes del completion y el lease vence. La siguiente operación de lease reconcilia la evidencia sin segundo preflight; solo hay una fila de evidencia y un evento `completed`. Patrón focal API **74/74**, notificaciones **101/101**, dominio **143/143**, UI **846/846** y build **112 módulos**. Sin egress, browser QA, staging o deploy.


### Evidencia AC-19 · observación safe-by-construction del worker · T292 · 2 nov 2026

El hook opcional del worker solo emite estados fijos, etapas allowlisted y provider/resultado allowlisted; los tests excluyen tenant/job/lease/verification IDs, credential version, mensaje, secretos y errores crudos. El callback best-effort no altera el trabajo y no existe sink/logger de producción conectado. Queue worker **7/7**, notificaciones **103/103**, API Portal **74/74**, dominio **143/143**, UI **846/846**, build **112 módulos**.


### Evidencia AC-19 · esquema cerrado de observaciones · T293 · 2 nov 2026

Las pruebas comparan el objeto completo de cada observación con campos permitidos y validan enums cerrados en las rutas idle/stopped/completed/failed/interrupted, incluyendo lease, preflight y completion. Errores sintéticos que contienen secretos y datos de contacto no aparecen en el payload. Queue worker **7/7**, notificaciones **103/103**; el build de T292 mantiene **112 módulos** y los gates de release siguen cerrados.


### Evidencia AC-19 · callback no muta el resultado de observación · T294 · 2 nov 2026

El evento entregado al callback está congelado. La mutación de status falla, el error del callback queda aislado y el resultado permanece `completed`. Worker focal **7/7**, notificaciones **103/103**, API Portal focal **74/74**, build **112 módulos** y guards PASS. No existe sink productivo ni egress.


### Evidencia AC-19 · redacción del callback de entrega Portal · T295 · 2 nov 2026

La proyección de `portal-delivery-worker.run()` ya no pasa resultados completos de `processOne` que incluyen `intentId`; observa solo eventType/estado allowlisted e inmutable. El callback que falla no provoca retry. Shutdown al tomar lease emite estado `interrupted` sin ID. Worker focal **14/14**, notificaciones **106/106**, API Portal **74/74**, build **112 módulos**.


### Evidencia AC-19 · matriz cerrada de estados de entrega Portal · T296 · 2 nov 2026

Tests cubren idle, interrupted, delivered, retry, failed, review_required y el mapeo seguro de estado desconocido a failed. Los eventos contienen solo `{eventType,status}`. Worker focal **15/15**, notificaciones **107/107**. Los proveedores son fakes y el registry permanece vacío.


### Evidencia de release · telemetría local no prueba runtime productivo · T297 · 2 nov 2026

Las pruebas de readiness mantienen `runtime_operations=not_verified`, `worker.portal-delivery=blocked`, registries sin factory y `externalConnectionsAttempted=false` aun cuando los cores locales tengan hooks de observación. Preflight falla cerrado sin imprimir secretos. Readiness/worker-runtime **11/11 PASS**; no hubo egress, staging o deploy.


### Evidencia de release · sinks de scanner/policy/export minimizados · T298 · 2 nov 2026

Scanner CLI pasa por formatter de status/count allowlisted; policy extraction y claim export filtran status. Claim export core emite solo status, rowCount y byteSize, sin IDs de claims/jobs/exports. Tests: scanner **40/40**, exports **30/30**, runtime/preflight/formatters **26/26**. No se añadió composición ni sink.


### Evidencia AC-19 · observación del scheduler de automatizaciones · T299 · 2 nov 2026

El callback de automation schedule quedó proyectado a `{eventType,status}` congelado; `approvalId`, `terminalReason`, action/claim IDs y payload no salen por el hook. Estados desconocidos pasan a `failed`. Fallos del observador no reintentan acciones ya finalizadas. Worker schedule **10/10 PASS**; build/CSP 112 módulos PASS. No se agregó sink productivo ni conexión externa.


### Evidencia AC-19 · observación de extracción de pólizas sin IDs · T300 · 2 nov 2026

El callback que antes recibía el resultado interno con `jobId` y `draftId` ahora recibe un evento congelado `{eventType:'policy.extraction',status}`. Estado inesperado se reduce a `failed`; fallo del observador no repite provider/finish. Suite canónica provider/source/worker/cancel/preflight/AI usage **31/31 PASS**. Sin provider real o sink productivo.


### Evidencia AC-19 · fallos de observación no cambian resultados de retención · T301 · 2 nov 2026

Errores de callbacks sync/async no reescriben purges completados como fallo ni detienen workers de retención/blob después del efecto. Campos visibles mantienen estados/conteos/códigos acotados; pruebas de seis workers **39/39 PASS**. Sin conexiones externas.


### Evidencia AC-19 · challenges, Portal y salida Backup auditados · T302 · 2 nov 2026

Contact challenge y credencial Portal toleran callback sync/async fallido sin falsear el resultado. Backup CLI serializa solo el resumen de `safeSummary` por modo; el contenido del dump, secretos y composición no se imprimen. Suites focales **22/22 PASS**; sin egress.


### Evidencia AC-19 · resumen de claim export validado · T303 · 2 nov 2026

El callback de claim export filtra estado a enum conocido y conserva solo contadores enteros no negativos. No expone IDs, datos de claim, CSV o paths. Error sync/async del observador no detiene export confirmado. Suites de export/retención/Portal credential/contact expiry **33/33 PASS**.


### Evidencia AC-19 · CLI de backup minimiza referencias internas · T304 · 2 nov 2026

Los resúmenes CLI de backup/restore omiten artifact/key IDs, SHA-256 y object version tras validar internamente el resultado por modo. Readiness y preflights imprimen checks agregados; storage reconcile solo publica modo/conteos y key usage excluye bytes/commitments. Auditoría focal **49/49 PASS**; build 112 módulos PASS.


### Evidencia de Gate 2 · bloqueo local actualizado · T305 · 2 nov 2026

`check:release-readiness` conserva 7 bloqueos estáticos y 7 gates no verificados, sin conexión externa. Config OIDC/DB/secret refs/document root faltantes; registries de cinco workers vacíos; IdP, storage, restore real, monitorización y autorización aún requieren evidencia. CI read-only y no-deploy PASS. Esto confirma readiness bloqueado, no constituye validación productiva.


### Evidencia de regresión local transversal · T306 · 2 nov 2026

API scratch loopback **845 total / 844 PASS / 0 fail / 1 skip opcional ClamAV**, Domain **143/143**, UI contracts **846/846**, build/CSP **112 módulos PASS**. API runner confirma que `ocs_local` quedó intacta. Readiness no cambia: los gates de infraestructura y release siguen sin verificar.


### Evidencia de crosswalk · censo del checkout actualizado · T308 · 2 nov 2026

El inventario local ahora contiene **1.218 paths**: **143/143** entradas listadas del snapshot presentes, **0 ausentes**, **1.075** paths del checkout no enumerados. El snapshot AC-13/T-24 mantiene **143/615 (`complete:false`)**; listar rutas no equivale a revisión full-file y no aumenta el denominador.

## Actualización suplementaria · T585 · AC-12 · 3 nov 2026

- El identity probe local del preflight scanner usa límites explícitos de 5 s para conexión, query driver y statement; respuestas de error son sanitizadas y el cliente se cierra.
- `npm run test:scanner`: **45/45 PASS**; `npm run test:clamav-local`: ClamAV 1.5.4 detectó patrón sintético, permitió fixture inocuo y rechazó base ausente; sin descarga de firmas (`officialSignaturesDownloaded:false`).
- El criterio AC-12 sigue parcial: fixtures sintéticos no verifican firmas oficiales vigentes, operación/recuperación en entorno objetivo, protección frente a malware real ni revisión independiente.

## Actualización suplementaria · T586 · AC-15 · 3 nov 2026

El filtro API de filas y resumen para `7d`/`30d` ahora excluye fechas futuras y mantiene inclusivo el día límite pasado, alineándose con el fallback sintético. Regresión de `accounting source mirror is immutable and reconciliation annotations are tenant-scoped and versioned` pasó mediante API runner (**75/75** total) sobre DB scratch aislada; incluye fecha futura y límite pasado y verifica que el mirror conserva ambas filas sin mutación. Sin conexión a Sheets; la aceptación de producción/staging sigue abierta.

## Revalidación suplementaria · Cliente 360 · T588 · 3 nov 2026

El contrato de Cliente 360 mantiene ocho tabs visibles y vinculadas a lecturas API seleccionadas; comprueba permisos independientes, loading/error/retry, scope por actor/cliente/versión de request, descarte de resultados obsoletos y actualización de proyecciones relacionadas tras cambios. Contratos UI focales: **28/28 PASS**. Runner API con patrón de cliente/claim/hipoteca/propiedad/policyholder/no enumeración: **143/143 PASS** en `ocs_test_32847_9d1a396184`; DB demo intacta. Incluye journey de relaciones, CRUD, revocación de capabilities, documentos de póliza, hipotecas y comparación de IDs inaccessible/unknown para cliente/claim. No se modificó runtime por no hallar una brecha reproducible. El bridge del browser no respondió: no se afirma QA visual. Esta revalidación no cambia AC-13/T-24, que sigue **143/615 (`complete:false`)**, no sustituye aceptación de Producto/revisión independiente y no verifica staging.

## Suplemento AC-14 · colección de propiedades por cliente · T589 · 3 nov 2026

La regresión `inaccessible client and claim IDs have the same observable 404 shape as unknown IDs` ahora compara también `GET /v1/properties?clientId=` para un cliente sintético de otra agencia y un UUID inexistente. Ambas respuestas conservan `200`, `{items:[],nextCursor:null}` y longitud de cuerpo igual; ninguna propiedad del tenant extranjero aparece. Runner API focal **75/75 PASS** en scratch `ocs_test_34541_ef77a79d62`; DB de demo intacta. Es cobertura adicional, sin cambio de runtime ni filtración reproducida. No mide diferencias temporales, no completa AC-14/AC-13 y no sustituye revisión independiente o staging.

## Suplemento AC-14 · colección de policyholders · T590 · 3 nov 2026

La regresión `inaccessible client and claim IDs have the same observable 404 shape as unknown IDs` ahora compara también el GET paginado de policyholders con `status=active&limit=1`, usando un parent tenant B y un parent UUID inexistente. Las respuestas son 404 equivalentes tras retirar el `traceId`, con content-type y longitud iguales. API runner focal **75/75 PASS** en scratch `ocs_test_35566_6df58430d2`; DB demo intacta. No se cambió runtime y no se reproduce una filtración. No mide tiempo ni otros side channels; AC-14 sigue parcial.

## Suplemento AC-13/T-24 · runner de pruebas API · T591 · 3 nov 2026

La revisión suplementaria íntegra de `server/test/run-api-tests.js`, `server/test/child-runner.js` y `server/db/local-config.js` no halló acceso de red no-local: el harness valida el par DB en loopback, crea una DB `ocs_test_*` y fabrica roles de prueba con nombres generados. Se añadieron pruebas para salida, timeout, SIGTERM/SIGKILL y rechazo de argumentos inválidos: **4/4 PASS**. Este archivo no está entre los 143 paths canónicos; por tanto el snapshot AC-13/T-24 permanece **143/615, `complete:false`**. No es revisión independiente ni verifica staging/producción.

## Actualización T592 · release readiness · 3 nov 2026

Revisión suplementaria íntegra de `server/production-release-readiness.js`: el informe exige pasar configuración y cada registry local, y conserva los siete gates de infraestructura/operaciones/autorización como `not_verified`; sin evidencia específica nunca reporta `ready`. `npm run test:production-boundary` **75/75 PASS**; build **131 módulos** + guardias Markdown, CSP y bundle PASS. El preflight sigue bloqueado, `externalConnectionsAttempted:false`; no se contactaron servicios. Bundle principal `full-demo` **505,34 kB**, warning sobre 500 kB. AC-13/T-24 no cambia de 143/615.

## Actualización T593 · bundle bajo demanda · 3 nov 2026

El readiness de Integrations y los exportadores CSV de reportes/firmas se cargan solo al abrir esa ruta o seleccionar la exportación. Se conservan estados loading/error/retry, cercado de navegación obsoleta y salida CSV local demo. Build **131 módulos PASS**; `full-demo` **499,69 kB** (505,34 kB antes, reducción 5,65 kB; umbral 500 kB intacto); UI contracts **941/941 PASS**, focal **6/6 PASS**, guard Markdown Git PASS. No hubo QA visual: CUA mostró las dos tabs existentes (OCS `127.0.0.1:5176`, error `127.0.0.1:5173`), pero el control devolvió `browser.user is unavailable`; no se abrieron/cerraron pestañas. La decisión de Portal queda confirmada: tras CLAIM NUMBER + ZIP CODE, el cliente elige un canal verificado; sin envío real. AC-13/T-24 continúa **143/615 (`complete:false`)**.

## Actualización T594 · selección de canal Portal obligatoria · 3 nov 2026

El helper de step-up demo ya no asigna `email` como default cuando falta `deliveryChannel`; no crea challenge sin una elección explícita entre canales verificados. UI contracts **941/941 PASS**; build **131 módulos**, chunk `full-demo` **499,69 kB**, locale/CSP/bundle guards PASS. El API ya revalida el canal seleccionado contra los contactos verificados tenant-scoped. Sin cambio a proveedores, envío real ni DB; browser QA visual no verificado porque CUA no puede controlar las pestañas existentes. AC-13/T-24 no cambia (**143/615**, `complete:false`).

## Suplemento de integración · T595 · 3 nov 2026

`npm run test:api` pasó **876/878**, cero fallos y dos skips intencionales (ClamAV con firmas oficiales opcionales y diagnóstico temporal Portal opt-in). El runner creó `ocs_test_58829_3538bdc3bf` en loopback, migró schema, cargó fixtures y limpió DB/roles temporales tras exit 0; `ocs_local` permaneció fuera del target. Esta evidencia integrada no modifica estados AC ni sustituye browser QA, staging, revisión independiente o Gate 2. AC-13/T-24 continúa **143/615 (`complete:false`)**.

## Suplemento AC-14 · bandeja interna de Mitigation · T662 · 3 nov 2026

Se agregó a `api.test.js` la comparación de `GET /v1/claims/:claimId/mitigation-requests` para un claim de tenant B frente a un UUID desconocido: ambos responden 404 con el mismo problema normalizado, Content-Type y longitud. No se halló diferencia de runtime; el handler valida el claim/scope antes de consultar la colección. Suite API scratch: **894 PASS / 0 FAIL / 2 SKIP opcionales**; runner limpia su DB temporal. Esta regresión no verifica tiempos, browser UI, staging ni revisión independiente; AC-14 y AC-13/T-24 siguen parciales.

## Suplemento AC-14 · asociación de email foreign-tenant · T663 · 3 nov 2026

El test de asociaciones locales inserta una fila sintética email→claim en tenant B. B obtiene el registro; A recibe la misma proyección sin asociación para esa source key y un source key inexistente, y la lista de A excluye el identificador de B. La fila se elimina en `finally`. API focal: **75/75 PASS** en DB scratch loopback limpiada por el runner. El handler existente ya filtraba por agency; esto añade evidencia API y no cambia el estado parcial AC-14 ni AC-13/T-24.

## Suplemento AC-14 · asociación telefónica foreign-tenant · T664 · 3 nov 2026

Una fila sintética phone→claim de tenant B se lee por B, pero para A produce la misma proyección no asociada que una source key desconocida y no aparece en su listado. El test elimina la fila en `finally`; el API ya filtraba por `agency_id`, sin cambio de runtime. Runner focalizado **75/75 PASS** sobre DB scratch loopback temporal. No equivale a QA visual, análisis temporal, staging ni revisión independiente.

## Suplemento AC-14 · colección de notas de cliente · T665 · 3 nov 2026

Se comparó `GET /v1/clients/:clientId/notes` para client de tenant B e ID inexistente desde el actor A; el test `assertSameNotFound` confirma 404 equivalentes. No se halló brecha de runtime. API focal **75/75 PASS** en scratch loopback temporal. Es evidencia API, no visual/timing/staging/revisión independiente; AC-14/AC-13/T-24 siguen parciales.

## Suplemento AC-14 · custom fields de claim · T666 · 3 nov 2026

La matriz de IDs inaccesibles ahora cubre `GET /v1/claims/:claimId/custom-fields` para claim de tenant B e ID inexistente; `assertSameNotFound` confirma el mismo 404 normalizado. No se halló brecha de runtime. API focal **75/75 PASS** en scratch loopback temporal. No constituye browser/timing/staging/revisión independiente; AC-14 y AC-13/T-24 siguen parciales.

## Suplemento AC-14 · drafts de extracción por claim · T667 · 3 nov 2026

La matriz integrada compara `GET /v1/claims/:claimId/document-extraction-drafts` para claim de otro tenant e ID inexistente. El actor de tenant A recibe la misma respuesta 404 normalizada; no se detectó fuga de runtime. API focal **75/75 PASS** sobre DB scratch loopback limpiada. No equivale a browser QA, evaluación temporal, staging ni revisión independiente.

## Suplemento AC-14 · detalle de draft de extracción · T668 · 3 nov 2026

El actor B leyó su draft sintético válido. El actor A pidió el ID foreign bajo un claim propio y se comparó con un ID inexistente en el mismo scope; `assertSameNotFound` confirmó status, content type, problema normalizado y longitud equivalentes. API focal **75/75 PASS** en scratch aislada. Fixture borrado en `finally`. No es evidencia de browser, timing, staging o revisión independiente.

## Suplemento AC-14 · asignables de claim · T669 · 3 nov 2026

`GET /v1/claims/:claimId/assignees?limit=1` compara claim de tenant B e ID inexistente desde actor A; ambos generan el mismo 404 verificado por status, content type, problema normalizado y longitud. API focal **75/75 PASS** en scratch loopback. Sin cambio de runtime; no cubre browser QA ni diferencias temporales.

## Suplemento AC-14 · policies list por clientId · T670 · 3 nov 2026

La consulta `GET /v1/policies?clientId=<foreign>` frente a `clientId=<unknown>` devolvió la misma página vacía a tenant A; se comprobaron cursor y longitud del cuerpo. API focal **75/75 PASS**, scratch limpiada. No se detectó diferencia; sin evidencia de navegador o timing.

## Suplemento AC-14 · property mortgage collection · T671 · 3 nov 2026

`GET /v1/properties/:propertyId/mortgages?limit=1` comparó property ajena y UUID inexistente desde tenant A. Se confirmó mismo 404 normalizado y tamaño de cuerpo. API focal **75/75 PASS** en scratch loopback; sin cambio runtime. No equivale a browser QA/timing/staging.

## Suplemento AC-14 · policies por propertyId · T672 · 3 nov 2026

`GET /v1/policies?propertyId=<foreign>` frente a `<unknown>` produjo páginas vacías iguales a actor A, con cursor nulo y misma longitud. API focal **75/75 PASS** en DB scratch. No se halló brecha runtime; sin browser/timing/staging.

## Suplemento AC-14 · mortgage detail foreign · T673 · 3 nov 2026

Un actor A consultó el ID real de mortgage sintético de tenant B bajo property foreign; se comparó con un mortgage ID desconocido bajo la misma property. Respuestas iguales (404, content type, problema normalizado y longitud). API focal 75/75; suite API completa 894/896 con 2 skips opcionales. No se detectó brecha runtime. No incluye evaluación de tiempo ni browser QA.

## Suplemento AC-14 · policy-source document list · T674 · 3 nov 2026

Se confirmó por fixture SQL un documento fuente sintético de tenant B. Actor A obtuvo la misma página vacía para el clientId foreign y para uno desconocido (cursor y longitud iguales). API focal **75/75 PASS** sobre scratch. No se afirma acceso del Adjuster B, no hubo cambio runtime ni verificación browser/timing.

## Suplemento AC-14 · policy-source content read · T675 · 3 nov 2026

El actor A consultó el content de documento sintético existente en el cliente de tenant B y se comparó con un documentId desconocido. Las respuestas son 404 equivalentes, verificado content type/problema normalizado/longitud. El fixture `metadata_only` no permite entregar bytes. API focal **75/75 PASS**; scratch limpiada. No equivale a browser QA o análisis temporal.

## Suplemento AC-14 · policy extraction jobs list · T676 · 3 nov 2026

Se confirmó job de tenant A por fixture SQL; tenant B con lectura configurada comparó el documento foreign e ID de documento desconocido bajo igual clientId. El listado devuelve páginas vacías equivalentes con cursor nulo y misma longitud. Test focal **75/75 PASS**; DB scratch limpiada. No cubre browser/timing/staging.

## Suplemento AC-14 · policy extraction drafts list · T677 · 3 nov 2026

Tenant B compara la collection de drafts para documentId foreign y unknown; la política mortgage visible se acota al test. Las páginas y bytes son iguales, sin revelar drafts. API focal 75/75 PASS sobre scratch aislada. No cubre browser/timing/staging/review independiente.

## Suplemento AC-14 · policy extraction apply-targets · T678 · 3 nov 2026

Actor A compara `GET .../apply-targets` para un borrador sintético existente de tenant B y un draft UUID desconocido bajo el mismo documento extranjero. `assertSameNotFound` valida status, content type, problema normalizado y longitud; API focal **75/75 PASS** en scratch aislada. Sin cambio runtime. Evidencia API solamente, sin análisis temporal, browser QA, staging o revisión independiente.

## Suplemento AC-14 · policy extraction job enqueue · T679 · 3 nov 2026

Actor B compara `POST .../extraction-jobs` contra un documento sintético foreign existente de tenant A con un documentId desconocido bajo el mismo clientId foreign. `assertSameHiddenJob` confirma 404, content type, problema normalizado y longitud equivalentes; el conteo de jobs de tenant B no cambia. Detalle/cancelación de job ya se comparan contra ID desconocido en el mismo scope. API focal **75/75 PASS** sobre scratch. Solo evidencia API.

## Suplemento AC-14 · policy extraction draft operations · T680 · 3 nov 2026

Se comparan detail, PATCH, submit, review, apply y apply-targets de un draft foreign existente y UUID desconocido bajo el mismo documento de tenant B. Las respuestas coinciden por `assertSameNotFound`. API focal **75/75 PASS**; DB scratch aislada. Sin evidencia browser/timing/staging.

## Suplemento AC-14 · draft sin side effects tras denegación · T681 · 3 nov 2026

Después de las operaciones de draft denegadas, query al scratch confirma estado `draft`, versión 1 y candidatos originales; no se añadieron audit events. API focal **75/75 PASS**. Sin cambio runtime; AC-14/AC-13/T-24 siguen parciales.

## Suplemento AC-14 · policy-source upload sin efectos laterales · T682 · 3 nov 2026

Los requests de intake policy foreign-vs-unknown son equivalentes; la carga registrada denegada deja el source fixture `metadata_only`/`not_uploaded`, sin bytes ni storage key. No crea metadata ni auditoría. API focal **75/75 PASS**. Solo scratch/API.

## Suplemento AC-14 · policy-source PATCH y archive · T683–T684 · 3 nov 2026

PATCH de filename y de `status: archived` sobre documento foreign contra documentId unknown tienen 404 equivalentes. Filename, estados, scan status, content/visibility revisions y audit-event count del dueño permanecen inalterados. API focal 75/75 cada ejecución; scratch aislada. Sin cambio runtime.

## Suplemento AC-14 · policy extraction apply denegado sin escrituras · T685 · 3 nov 2026

Apply para draft foreign existente y draft desconocido bajo el mismo documento responde igual; properties, policies, mortgages, claims y audit-event count del tenant propietario conservan sus conteos. API focal **75/75 PASS**, scratch aislada. Sin cambio runtime.

## Consolidación AC-14 · policy/extraction T679–T686 · 3 nov 2026

La suite API completa vuelve a pasar con **894/896** (0 fallas, 2 skips opcionales); UI contracts **988/988**, dominio **168/168**, build 136 módulos y guards. El cambio fue solo en pruebas/documentación local. No acredita navegador, timing, staging ni revisión independiente.

## Suplemento AC-14 · draft create sin escritura · T687 · 3 nov 2026

Conteo del propietario del documento permanece igual tras `POST .../extraction-drafts` cross-tenant denegado; foreign vs unknown source tiene respuesta equivalente. API focal **75/75 PASS** en scratch aislada.

## Suplemento AC-14 · policyholder lifecycle · T689–T690 · 3 nov 2026

GET list, POST, PATCH y DELETE quedan comparados para tenant foreign. POST no crea fila; patch/delete no cambian el registro; los probes denegados no aumentan los audit events del policyholder. API focal 75/75 en scratch, sin cambio runtime.

## Suplemento AC-14 · source-key email/phone · T692 · 3 nov 2026

Las asociaciones foreign y desconocidas presentan proyección normalizada con content type y tamaño de cuerpo idénticos; las listas tenant-local excluyen source keys del otro tenant. Focal API **76/76 PASS**. Sin proveedores/inboxes reales.

## Suplemento AC-14 · contact challenge · T693 · 3 nov 2026

Creación de desafío de email simulada sobre cliente foreign vs desconocido produce 404 indistinguibles y no añade challenge, local outbox intent o auditoría. API focal **75/75 PASS**, scratch aislada; ningún mensaje/código generado para actor sin scope.

## Consolidación AC-14 · asociaciones/contact challenge · T694 · 3 nov 2026

API completa post-T692/T693 **894/896** (0 fallas, 2 skips opcionales), UI 988/988, dominio 168/168, build 136 módulos vigente. No hubo cambio runtime, browser QA o despliegue.

## Suplemento AC-14 · contact challenge verify · T695 · 3 nov 2026

Verify foreign challenge vs ID desconocido devuelve 404 indistinguible; challenge sintético queda pending con intentos 0, sin evento y eliminado en finally. API focal **75/75 PASS**, scratch aislada; no se genera ni envía código.

## Consolidación AC-14 · contact scope · T696 · 3 nov 2026

API completa post-T692–T695 **894/896** (0 fallas, 2 skips), UI/domain/build y guards vigentes; solo cambios de prueba/documentación local. No hay evidencia browser/timing/staging.

## Suplemento AC-14 · portal first-factor · T697 · 3 nov 2026

Los dos primeros factores aprobados (claim+ZIP y email+ZIP+last name) con identidad/email verified únicamente de B, al probarse contra agency A, devuelven el mismo 401 genérico que credenciales unknown; no exponen canales enmascarados ni crean challenge, sesión o delivery intent. API focal **75/75 PASS**; fixtures restaurados.

## Regresión AC-14 · portal first-factor · T698 · 3 nov 2026

Suite API completa post-T697: **895/897** (895 pass, 0 fail, 2 skips opcionales), con los dos métodos de acceso y sus comparaciones foreign-vs-unknown incluidos. Base scratch aislada y retirada. Sin cambio runtime; no es evidencia de navegador, timing, staging ni revisión independiente.

## Contrato de acceso Portal · selección de canal · T699 · 3 nov 2026

El cliente elige uno de los canales verificados luego del primer factor; la API devuelve solo destinos enmascarados, rechaza un canal que deja de estar verificado y crea solo el intent local `local_capture`/`simulated`. Step-up completa con código sintético local. Focal **75/75 PASS**, DB scratch; no hay envío real ni prueba visual en T699.

## AC-14 · generación compuesta de artefacto documental · T700 · 3 nov 2026

La generación con claim y plantilla ambos de tenant B se compara con claim y plantilla inexistentes desde A; responde 404 equivalente por problema normalizado, tipo y longitud. Los conteos de documentos generados en A/B no cambian; plantilla y auditoría foreign permanecen intactas. Focal **75/75**; API completa **895/897**, 0 fallas/2 skips opcionales; DB scratch. Sin cambio runtime, browser/timing/staging ni revisión independiente.

## AC-14 · extracción desde fuente de documento foreign · T701 · 3 nov 2026

Desde claim A, `POST /v1/claims/:claimId/documents/:documentId/extraction-drafts` con documento de B se compara con un document ID inexistente. Ambos 404 son iguales por problema normalizado, content type y longitud. El conteo de drafts A, idempotency outcomes A y audit events del documento B no cambian. Focal **75/75**; API completa **895/897**, DB scratch. Sin cambio runtime ni evidencia de browser/timing/staging/revisión independiente.

## AC-14 · recepción binaria de documento de claim · T702 · 3 nov 2026

`POST /v1/claims/:claimId/documents/:documentId/content` con documento de B bajo claim A válido vs ID desconocido devuelve 404 equivalente. La fila B conserva status, scan status, byte size, storage key y versión; no se crea evento `document.content_quarantined` ni idempotency outcome. Focal **75/75**; API completa **895/897**, DB scratch. Prueba API no inspecciona el filesystem directamente ni sustituye QA temporal/visual o revisión independiente.

## AC-14 · filtro de cliente en índice global de documentos · T703 · 3 nov 2026

`GET /v1/documents?clientId=` para client B vs UUID desconocido desde A devuelve en ambos casos status 200, página `{items:[], nextCursor:null}`, mismo content type y longitud. Los documentos de B no aparecen. Focal **75/75**; API completa **895/897**, DB scratch; sin cambio runtime, browser/timing/staging o review independiente.

## Consolidación policyholder · T691 · 3 nov 2026

API completa post-T689/T690 **894/896**, cero fallas; 2 omisiones opcionales. UI/domain/build de T688 siguen aplicando porque el cambio posterior solo tocó pruebas/documents. No hubo browser QA ni despliegue.

## Consolidación policy/extraction · T688 · 3 nov 2026

Suite API **894/896** (0 fallas, 2 skips opcionales), UI **988/988**, dominio **168/168**, build **136 módulos** y guards PASS tras T683–T687. No se acredita browser, timing, staging o revisión independiente; AC-14 global/AC-13/T-24 siguen parciales.


## AC-14 · filtro de cliente en índice global de claims · T704 · 3 nov 2026

`GET /v1/claims?clientId=` para cliente de B vs UUID inexistente desde actor A devuelve en ambos casos status 200 y `{items:[], nextCursor:null}`, con el mismo content type y longitud; ningún claim de B aparece. Focal **75/75** y API completa **895/897**, 0 fallas y 2 skips opcionales; DB scratch aislada. Solo cambio de prueba y documentación local, sin cambio runtime, browser/timing/staging ni revisión independiente.


## AC-14 · búsqueda en índice global de claims · T705 · 3 nov 2026

Desde el actor A, buscar por el UUID exacto de claim B (`GET /v1/claims?q=...`) se compara con búsqueda por UUID aleatorio. Ambos retornan 200 con página vacía idéntica `{items:[], nextCursor:null}`, mismo content type y longitud; no se infiere la existencia del claim foreign. Focal **75/75**, API **895/897**, 0 fallas y 2 skips opcionales; scratch aislada. Solo prueba/documentación; sin runtime, browser/timing/staging o revisión independiente.


## AC-14 · asociaciones legibles bajo claim · T706 · 3 nov 2026

`GET /v1/claims/:claimId/portal-requests`, `/mitigation-requests` y `/mitigation-shares`, con claim de B o claim inexistente desde A, producen en cada pareja el mismo 404 normalizado, tipo de contenido y longitud. Focal **75/75**; API **895/897**, 0 fallas y 2 omisiones opcionales; DB scratch aislada. Solo cambios de prueba/documentación; sin runtime, browser/timing/staging ni review independiente.


## AC-14 · restore de historial foreign bajo claim accesible · T707 · 3 nov 2026

Para `POST /v1/claims/:claimId/relationship-history/:historyId/restore`, se compara claim A válido + history ID de B con claim A + history ID inexistente. Ambas respuestas son 404 con problema normalizado, content type y longitud iguales. La versión/auditoría del claim A no cambian y el evento B sigue intacto. Focal **75/75**; API **895/897**, sin fallas y 2 skips opcionales; scratch aislada. Solo prueba/documentación local; sin runtime, browser/timing/staging o review independiente.


## AC-14 · metadata de documento foreign bajo claim local · T708 · 3 nov 2026

`GET /v1/claims/:claimId/documents/:documentId` con claim A y documento de B se compara con ID desconocido. Ambos retornan 404, igual problema normalizado, content type y longitud. La lectura de contenido ya cubierta tampoco accede a storage. Focal **75/75**; API **895/897**, 0 fallas/2 skips; DB scratch aislada. Solo prueba/documentación local; sin runtime, browser/timing/staging o review independiente.


## AC-14 · publicación de documento foreign bajo claim accesible · T709 · 3 nov 2026

Para `PUT /v1/claims/:claimId/documents/:documentId/publication`, claim A válido y documento B se compara con claim A + document ID inexistente. Las respuestas son 404 equivalentes en problema normalizado, content type y longitud. Audiencia/revisión de B queda intacta y no se guardan outcomes idempotentes. Focal **75/75**; API **895/897**, 0 fallas/2 skips; scratch aislada. Solo test/documentación local, sin runtime/browser/timing/staging/review independiente.


## AC-14 · listado de extraction drafts foreign bajo cliente local · T710 · 3 nov 2026

`GET /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts` consulta documento B usando cliente A y se compara con ID documental inexistente bajo A. Ambas respuestas son 200 con `{items:[],nextCursor:null}` y content type/content length iguales. Focal **75/75**; API **895/897**, 0 fallas y 2 skips opcionales; scratch aislada. Solo prueba/documentación local; sin runtime/browser/timing/staging/review independiente.


## AC-14 · apply-targets de extracción foreign bajo cliente local · T711 · 3 nov 2026

`GET /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply-targets` con cliente A y source/draft B se compara con source/draft IDs desconocidos. Ambas respuestas son 404 equivalentes por problema, content type y longitud, sin proyectar objetivos de aplicación. Focal **75/75**; API **895/897**, sin fallas y 2 skips opcionales; scratch aislada. Solo test/documentación local; sin runtime/browser/timing/staging/review independiente.


## AC-14 · apply de policy extraction foreign bajo cliente local · T712 · 3 nov 2026

`POST /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/apply` con cliente A y documento/draft B se compara con IDs de fuente/draft inexistentes bajo A. Ambas respuestas son 404 equivalentes por problema normalizado, content type y longitud; no se guarda snapshot idempotente. Focal **75/75**; API **895/897**, 0 fallas y 2 omisiones opcionales; scratch aislada. Solo test/documentación local, sin runtime/browser/timing/staging/review independiente.


## AC-14 · edición de draft de extracción foreign bajo claim local · T713 · 3 nov 2026

Para `PATCH /v1/claims/:claimId/document-extraction-drafts/:draftId`, el draft de claim A probado por actor B se compara con un ID desconocido bajo el mismo claim. Ambas respuestas son 404 equivalentes (problema normalizado, content type, longitud); el draft original, su auditoría y replay records no cambian. Focal **75/75**; API **895/897**, 0 fallas/2 skips; scratch aislada. Solo test/documentación local; sin runtime/browser/timing/staging/review independiente.

## AC-14 · cancelación de extraction job con documento padre incorrecto · T714 · 3 nov 2026

`POST /v1/clients/:clientId/policy-documents/:documentId/extraction-jobs/:jobId/cancel` con cliente local y job asociado a otro documento real del mismo cliente se compara con un ID de job desconocido bajo ese otro documento. Ambas respuestas son 404 equivalentes por problema normalizado, content type y longitud. El job fuente conserva `queued`/`attempts=0`, sin evento de auditoría ni outcomes idempotentes. Focal **75/75**; API **897 total, 895 pass, 0 fail, 2 skips opcionales**; scratch aislada. Solo prueba/documentación local; sin runtime/browser/timing/staging/review independiente.

## AC-14 · replay de extracción ligado a cliente/documento/job · T715 · 3 nov 2026

Tras cancelar un job con una clave válida, se repite esa misma clave bajo otro documento del mismo cliente para el job real y para un job desconocido. Ambos devuelven el conflicto genérico `409` con problema normalizado, content type y longitud equivalentes. El snapshot aceptado conserva `{id}`, el job sigue cancelado y no se duplica la auditoría. Focal **75/75**; API **897 total, 895 pass, 0 fail, 2 skips opcionales**; scratch aislada. Solo pruebas/docs locales; sin runtime/browser/timing/staging/review independiente.

## AC-14 · review de policy extraction draft bajo documento alternativo · T716 · 3 nov 2026

`POST /v1/clients/:clientId/policy-documents/:documentId/extraction-drafts/:draftId/review` con un draft existente de otro documento del mismo cliente se compara con draft desconocido bajo un segundo documento real. Ambas respuestas son 404 equivalentes por problema normalizado, content type y longitud. No se agrega auditoría ni outcome idempotente; el draft queda intacto en estado `draft`, versión 1. Focal **75/75**; API **897 total, 895 pass, 0 fail, 2 skips opcionales**; scratch aislada. Solo pruebas locales; sin runtime/browser/timing/staging/review independiente.

## AC-14 · review de claim extraction draft bajo claim alternativo · T717 · 3 nov 2026

Para `/v1/claims/:claimId/document-extraction-drafts/:draftId/review`, se compara un draft real asociado a claim A bajo otro claim sintético de la misma agencia con un draft ID desconocido bajo ese claim alternativo. Ambas respuestas son 404 equivalentes (problema normalizado, content type y longitud). El draft fuente y su auditoría permanecen intactos; no se guardan outcomes idempotentes. Focal **75/75**; API **897 total, 895 pass, 0 fail, 2 skips opcionales**; scratch aislada. Solo pruebas locales; sin runtime/browser/timing/staging/review independiente.

## AC-14 · submit/replay de claim extraction draft bajo claim alternativo · T718 · 3 nov 2026

El submit inicial de un draft asociado a claim A bajo otro claim de la misma agencia se compara con un draft desconocido bajo ese claim: ambos 404 equivalentes (problema normalizado, content type y longitud), sin audit/idempotency ni mutación. Tras el submit correcto, replay de la misma clave para draft real y desconocido bajo el claim alternativo produce conflictos 409 equivalentes. Snapshot `{id}`, estado del draft y auditoría original se conservan. Focal **75/75**; API **897 total, 895 pass, 0 fail, 2 skips opcionales**; scratch aislada. Solo test local; sin runtime/browser/timing/staging/review independiente.

## AC-14 · replay de review de claim extraction bajo claim alternativo · T719 · 3 nov 2026

Después de aceptar un review real bajo claim A, se reutiliza la misma clave bajo otro claim de la misma agencia para draft real y desconocido. Ambos devuelven conflicto genérico 409 equivalente (problema normalizado, content type y longitud); no se re-proyecta el draft, no hay segunda auditoría y el snapshot `{id}` permanece. Focal **75/75**; API **897 total, 895 pass, 0 fail, 2 skips opcionales**; scratch aislada. Solo pruebas; sin runtime/browser/timing/staging/review independiente.

## AC-14 · lectura/listado de claim extraction draft bajo claim alternativo · T720 · 3 nov 2026

Con rol reviewer, el draft se encuentra en la lista de su claim original y no aparece en la colección de otro claim de la misma agencia. El GET individual del draft bajo claim alternativo devuelve 404 equivalente a un draft ID desconocido por problema normalizado, content type y longitud. Lecturas no alteran el estado, auditoría o idempotencia. Focal **75/75**; API **897 total, 895 pass, 0 fail, 2 skips opcionales**; scratch aislada. Solo pruebas; sin runtime/browser/timing/staging/review independiente.

## AC-14 · crear claim extraction draft con documento ligado a claim distinto · T721 · 3 nov 2026

Para `POST /v1/claims/:claimId/documents/:documentId/extraction-drafts`, se solicita con claim A un documento real, PDF limpio, ligado a claim B del mismo tenant; se compara con document ID desconocido bajo A. Ambas respuestas son 404 equivalentes (problema normalizado, content type y longitud). No se crea draft para A ni resultado idempotente. Focal **75/75**; API **897 total, 895 pass, 0 fail, 2 skips opcionales**; DB scratch aislada. Solo prueba local; sin runtime/browser/timing/staging/review independiente.


## Suplemento AC-14 · transición de cuarentena de email attachments · T1054 · 5 nov 2026

La transición `POST /v1/agency/email-attachment-quarantines/:quarantineId/transitions` se ejecutó como Admin sintético de agencia B contra una fila de cuarentena de agencia A y un ID aleatorio inexistente. Ambos devuelven `404` equivalentes por `application/problem+json`, problema normalizado y longitud; la fila/evento de A no cambia y no se persiste idempotencia en B. Focal **82/82 PASS** en PostgreSQL desechable loopback/tmpfs. El handler ya filtraba `agency_id + id`; no hubo cambio runtime. AC-14 sigue parcial: esta prueba no mide tiempo/ingress/CDN ni sustituye inventario restante, staging o revisión independiente.


## Suplemento AC-14 · creación de propuesta desde regla de automatización · T1055 · 5 nov 2026

`POST /v1/agency/automation-rules/:ruleId/proposals` recibió como actor A el ID de una regla sintética de agencia B y un UUID inexistente. Ambos retornos `404` coinciden en `application/problem+json`, problema normalizado y longitud. La regla/auditoría de B, aprobaciones de A e idempotencia no cambian. API focal **82/82 PASS**; suite integrada **980 total · 978 PASS · 0 FAIL · 2 SKIPPED**, boundary **281/281**, control plane y build PASS. El handler ya acotaba la búsqueda a `agency_id + rule_id`; sin cambio runtime. AC-14 sigue parcial por las rutas restantes, temporalidad y revisión/staging independientes.

### Suplemento AC-13 · aliases de excepción definidos por `catch` · T1207 · 2026-11-06

El guard lexical `rawExceptionOutput` ya reconocía alias comunes (`error`, `err`, etc.), pero una regresión con `catch (caughtError) { console.error('worker failed', caughtError); }` pasó inadvertida. La nueva prueba reprodujo ese falso negativo antes del ajuste. El detector ahora añade los identificadores capturados por clauses `catch` al conjunto de aliases que deben rechazarse en sinks stdout/stderr/console/logger. `node --test server/test/error-reporting.test.js`: **11/11 PASS**; `npm run test:production-boundary`: **403/403 PASS**. No se encontró un sink runtime inseguro; el runtime reconstruye telemetry con allowlists y Fastify mantiene `logger:false`/`requestIdHeader:false` con `genReqId` server-side. Sin cambios de runtime/schema, ni llamadas externas. Alcance lexical (no AST), limitado a `catch` con binding identificador; AC-13 y T-24 siguen parciales y requieren inventario completo, revisión independiente y evidencia de staging.
## Suplemento AC-13 · feed de auditoría de agencia en Support · T1244 · 6 nov 2026

La pantalla Support reemplaza la tarjeta de eventos ficticios y la acción que desviaba a Settings por `GET /v1/activity`, ya protegido con `audit.read_all`. El feed pagina en lotes acotados, refresca, deduplica, invalida respuestas atrasadas al cambiar agencia/miembro/rol y muestra loading/error/retry/empty. La vista omite actor, IDs y payload; localiza labels ES/EN. Focal **11/11 PASS**, UI **1286/1286 PASS**, crosswalk **19/19** y build **184 módulos PASS**. Evidencia local de interfaz/contrato, no de retención operacional, staging ni revisión independiente; AC-13 continúa parcial.

## Suplemento AC-13 · cursor del feed global de auditoría · T1245 · 6 nov 2026

Se insertan tres eventos sintéticos de agencia A con timestamps ordenables. `GET /v1/activity?limit=1` recorre las tres páginas sin pérdida ni repetición; cursor emitido por un Admin se rechaza con 400 al reutilizarlo con otra identidad Admin/membership de la misma agencia y un adjuster de agencia B sin `audit.read_all` recibe 403. Las proyecciones solo devuelven la allowlist de metadatos; los errores/lecturas no cambian el ledger. Runner PostgreSQL 17 descartable API **998 total · 996 PASS · 0 FAIL · 2 SKIPPED**; UI **1286/1286**, build **185 módulos**, crosswalk **19/19**. Evidencia local adicional; AC‑13 sigue parcial hasta política/operación de retención, review independiente y staging.

## Suplemento AC-14 · aplicación de propuesta documental Assistant cross-tenant · T1293 · 7 nov 2026

En el recorrido local de generación documental se creó una aprobación sintética perteneciente a la agencia B. Al intentar aplicarla desde agencia A bajo un claim y plantilla accesibles de A, su respuesta 404 coincide en tipo de contenido, problema normalizado y longitud con la de un UUID desconocido. Se comprobó que no se crea ningún `generated_template` en A, la aprobación B conserva `draft/version 1` y los intentos denegados no dejan snapshots idempotentes en A. API focal **82/82 PASS**; AC-14 sigue parcial para otras rutas/canales laterales y revisión temporal/staging independiente.


### Suplemento T1554 · AC-01 · 8 nov 2026

- `src/claim-create-choice-freshness.test.js` reproduce que una página cursor tardía de propiedades/pólizas/policyholders podía reinstalar una lista anterior después de cambiar de tab y refrescar sus filas. Las tres rutas ahora validan actor, rol, agencia, cliente, generación, tab de Claims, request generation y referencia exacta de la página; el `busy` se libera incluso si la respuesta queda obsoleta. Los tests diferidos verifican que la lista recién cargada permanece intacta.
- Focales **337/337 PASS**, UI **1,577/1,577**, `npm run verify:local` PASS. Evidencia local de UI con datos sintéticos, no validación visual ni staging; AC-01 conserva sus gates de aceptación de producto/roles y producción.

### Suplemento T1555 · AC-01 · 8 nov 2026

- El test diferido `claim-assignee-request-freshness.test.js` detectó que un selector de responsables elegibles podía aplicar la respuesta tras revocarse `claims.assign`. El loader ahora vuelve a validar la capacidad al commit, descarta el resultado denegado y limpia candidatos/cursor/selección/loading. Un segundo caso confirma que una página de FL no pisa la lectura de GA más reciente.
- Focales **314/314**, UI **1,579/1,579** e integrada `verify:local` PASS. Evidencia de regresión local con actor/capacidad simulados; no prueba revocación real del IdP ni reemplaza la aceptación de roles/staging; AC-01 sigue cubierto localmente con esas limitaciones.

### Suplemento T1556 · AC-01 · 8 nov 2026

- Reasignación de claim bajo `claims.assign`: respuesta 403 elimina candidatos elegibles, cursor y selección cacheados y deshabilita esa acción. Si la capacidad se revoca mientras el cliente de sesión se resuelve, el test confirma que no se despacha la mutación.
- Tests focales **362/362**, UI **1,581/1,581**, `npm run verify:local` PASS. Evidencia local con actor y capacidades simulados; no reemplaza validación del IdP ni aceptación/staging; AC-01 mantiene sus gates productivos.

### Suplemento T1557 · AC-01 · 8 nov 2026

- La transición de etapa vuelve a validar `claims.write` al obtener el cliente de sesión; una revocación previa al despacho impide el write. La denegación 403 apaga la capacidad de escritura y el cleanup termina el indicador de mutación para el claim vigente.
- Focales **365/365**, UI **1,583/1,583**, `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local sintética; IdP, staging y aceptación productiva siguen fuera de esta prueba.

### Suplemento T1558 · AC-01 · 8 nov 2026

- La edición de campos revalida `claims.write` después de resolver sesión y antes del PATCH; una revocación previa al despacho evita la mutación. El 403 borra la capacidad de escritura local y finaliza el estado busy sin permitir que una respuesta obsoleta reemplace el claim vigente. Guardado autorizado mantiene `version` optimista y refresca detalle/cartera.
- Focales **356/356**, UI **1,586/1,586**, `npm run verify:local` PASS. Evidencia sintética local; no certifica revocación OIDC real, staging ni aceptación de usuario.

### Suplemento T1559 · AC-01 · 8 nov 2026

- El guardado de perfil en workspace autenticado vuelve a comprobar `clients.write` tras resolver sesión y antes del PATCH. Si el permiso se revoca durante esa espera, no se envía la mutación. Un 403 retira la capacidad local de escritura, conserva la lectura permitida y libera el indicador de guardado ligado al perfil/claim actual. La ruta permitida mantiene versión optimista y actualiza sus proyecciones relacionadas.
- Focales **367/367**, UI **1,589/1,589**, `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local sintética; no representa revocación real OIDC ni staging.

### Suplemento T1560 · AC-01/AC-18 · 8 nov 2026

- Guardar y archivar/restaurar Mortgage revalidan `clients.write` y `mortgageVisibility=visible` tras resolver la sesión y antes de la mutación. Revocar permiso impide el write; un 403 apaga la capacidad sin borrar lecturas aún permitidas. `saving` se limpia para el mismo contexto hipotecario. El guardado mantiene control de versión e idempotencia.
- Focales **354/354**, UI **1,594/1,594**, `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local sintética; no equivale a revocación OIDC real ni a staging.

### Suplemento T1561 · AC-12/AC-18 · 8 nov 2026

- Un 403 al crear metadata, subir bytes o editar metadata oculta `documents.write`, descarta bytes pendientes y vuelve a cargar la lista con `documents.read` si está disponible. Si el permiso se pierde entre metadata y contenido, se detiene antes de la transferencia y el registro existente se conserva como `metadata_only`. Guardado autorizado conserva el flujo metadata → cuarentena de bytes; estados parciales no se etiquetan como archivo recibido ni limpio.
- Pruebas dinámicas del panel **22/22**, UI **1,599/1,599**, `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local sintética; escaneo operativo, permisos OIDC reales y staging permanecen sin verificar.

### Suplemento T1562 · AC-12/AC-18 · 8 nov 2026

- La carga diferida de titulares del portal solo actualiza el panel si `clients.read` y `documents.publish` continúan vigentes. Un 403 al leerlos limpia las asociaciones de publicación y revoca ambas capacidades; un 403 al publicar revoca solo `documents.publish`, limpia selección y mantiene la lectura interna aún autorizada. La acción denegada no se presenta como guardada/publicada; una publicación autorizada sigue confirmándose y refresca la lista.
- Regresiones dinámicas **4/4**; focales **101/101**; UI **1,603/1,603**; `npm run verify:local` PASS. API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia sintética local; no verifica revocación OIDC real, cliente de portal ni staging.

### Suplemento T1563 · AC-12/AC-18 · 8 nov 2026

- Un 403 al revisar drafts oculta la acción de revisión y retira `documents.review_extraction`, conservando drafts legibles y capacidad de extracción autorizada. Un 403 al aplicar retira `documents.review_extraction` y `claims.write`; la acción no se presenta como aplicada y se conservan lecturas permitidas. Si se revoca `claims.write` durante la lectura previa del claim, la verificación inmediatamente anterior al despacho detiene el write.
- Pruebas dinámicas **4/4**; focales e i18n **97/97**; UI **1,608/1,608**; `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia sintética local; no demuestra revocación IdP real, staging ni operación del proceso externo de extracción.

### Suplemento T1564 · AC-12/AC-18 · 8 nov 2026

- La descarga recibe una señal cancelable. Invalidez/destrucción de la vista aborta la solicitud y eleva la generación; bytes tardíos no crean URL ni enlace. Un 403 redacciona la proyección documental. El `ObjectURL` autorizado se revoca después del handoff acotado o inmediatamente al limpiar la vista.
- Pruebas de panel/cliente API **74/74**; UI **1,614/1,614**; `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local automatizada; no demuestra cancelación de navegador real ni revocación OIDC/staging.

### Suplemento T1565 · AC-12/AC-18 · 8 nov 2026

- Un 401/403 en la biblioteca global borra metadatos previamente cargados, elimina `documents.read` del snapshot y cambia la generación para descartar páginas tardías. Revalidar permisos limpia las capabilities anteriores y vuelve a leer bajo el alcance nuevo.
- Regresiones de biblioteca + i18n **8/8**; focal consolidado **83/83**; UI **1,616/1,616**; `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local sintética; no prueba OIDC real ni concurrencia en navegador/staging.

### Suplemento T1566 · AC-01/AC-18 · 8 nov 2026

- 401/403 en lista, detalle o checklist de tareas elimina `tasks.read`, invalida respuestas pendientes y limpia filas, detalle y datos derivados. La recuperación consulta de nuevo capacidades antes de cargar; una respuesta de contexto reemplazado no restaura datos anteriores.
- Regresiones de tarea + i18n **85/85**; UI **1,618/1,618**; `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local sintética; no representa sesión OIDC desplegada ni prueba visual en navegador.

### Suplemento T1567 · AC-12/AC-18 · 8 nov 2026

- 403 en historial documental elimina solo `activity.read` y sus eventos cacheados; preserva lecturas/escrituras documentales permitidas. Una página válida permanece vinculada al documento actual; 401 sigue redaccionando el expediente autenticado.
- Pruebas focales e i18n **96/96**; UI **1,620/1,620**; `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia sintética local; no verifica identidad OIDC real ni concurrencia de staging.

### Suplemento T1568 · AC-01/AC-18 · 8 nov 2026

- 401 en calendario redacciona de inmediato eventos, formulario y permisos antes de esperar la inspección de sesión. Si se confirma sesión inválida se cierra el workspace; si no, scope de claim permanece. 403 de lectura elimina solo calendario; 403 de escritura conserva su lectura independiente.
- Pruebas de scope/navegación **305/305**; UI **1,621/1,621**; `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local sintética, no un IdP ni navegador/staging real.

### Suplemento T1569 · AC-12/AC-18 · 8 nov 2026

- Ante 401, la transferencia de bytes se cancela antes de redaccionar los datos cacheados; una respuesta tardía de metadata no puede iniciar el envío de bytes. Ante 403 de `documents.write`, se aborta la carga y se limpian sus bytes/selecciones, conservando permisos de lectura independientes.
- Focales **26/26**; UI **1,623/1,623**; `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local sintética; no prueba revocación real de IdP ni concurrencia de navegador/staging.

### Suplemento T1570 · AC-12/AC-18 · 8 nov 2026

- Un upload metadata-only recuperado desde la lista del claim reusa su metadata bajo la sesión y claim actuales y exige seleccionar nuevamente el archivo con nombre/tipo coincidente. Desmontar el panel aborta el trabajo y elimina referencias al archivo y al estado pendiente.
- Pruebas focales **28/28**; UI **1,625/1,625**; `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. La comprobación es sintética/local y no acredita navegador o IdP desplegado.

### Suplemento T1571 · AC-12/AC-18 · 8 nov 2026

- Upload Policy revalida permisos y snapshot tras la espera asíncrona y elimina la selección local si cambia la sesión, `documents.write` o visibilidad Mortgage. El alta Mortgage revalida write/visibilidad antes del envío, liga respuesta al snapshot/rol/agencia y termina busy/filas cuando se reemplaza el contexto.
- Focales **20/20**; UI **1,628/1,628**; `npm run verify:local` PASS; API **1,029 · 1,027 PASS · 0 FAIL · 2 SKIPPED**. Evidencia local sintética; no sustituye autorización real del backend ni prueba visual/staging.
