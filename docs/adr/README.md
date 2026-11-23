# Actualización T2013 · ADR-0010

[Recuperación de escrituras Portal](0010-portal-request-write-intents.md): recibos/fences mínimos y durables, sin payload de formulario en storage. Base backend/SDK RF01–06; MW01–04 siguen abiertos. No nueva decisión humana.

---

# Actualización local · T1993 · 2026-11-13

Sharing Claim/Client aceptado **como flujo local**, tras auditar SU01–SU06: cursores propios/recibidos25→26 y grants25→26 en navegador, conservación de cursor de personas corregida y formularios sin issues tras carga nueva. Contratos26/26,UI3778,H3 actual; API integralT1992 del backend intacto reutilizada1385PASS/2SKIP. Bundle df9c8ebbe193c7dc122d no desplegable.

Informe: `tasks/OCS_WAVE_REPORT_2026-11-13_T1993_SHARED_VIEWS_CURSORS.md`. Auditoría de cierre: `tasks/acceptance/staff-shared-views-cursor-native-2026-11-13-t1993.md`. **Objetivo full-stack/fase global abiertos**; siguiente T1994: reconciliar roadmap completo de siete grupos/40destinos y evidencia para elegir siguiente brecha funcional, sin repetir sharing ya aceptado.

Todo local-only: recursos propios retirados, QA362/45PIDs/Chrome37 preservados. Sesión shim no acredita OIDC/staging/producción. Gates0PASS/40BLOCKED/7NOT VERIFIED, registro vacío, D15/T1885 y decisiones aprobadas intactos. Sin acciones externas.

---

# Actualización local · T1992 · 2026-11-13

Auditoría nativa de compartir Claim/Client sobre fuentes actuales y datos sintéticos: recuperación tras ACK perdido y reload, lookup/fence sin cuerpo persistido, hold/borrado/revocar/regrant, aplicación bajo permisos propios y denegación actual. Se corrigieron foco de apertura/cierre/recuperación, etiquetas de destinatarios tras reload, nombres accesibles y controles móviles.

Evidencia y límites: `tasks/OCS_WAVE_REPORT_2026-11-13_T1992_SHARED_VIEWS_NATIVE.md`; auditoría criterio por criterio: `tasks/acceptance/staff-shared-views-native-2026-11-13-t1992.md`. **Fase abierta:** falta paginación exhaustiva controller/N y atribución de issues de formularios. Siguiente T1993: reconciliar hashes/resultados/artefactos, cubrir esas brechas sin repetir ACK/SQL vigentes y volver al inventario original antes de cerrar fase.

Todo permanece local-only. Shim de sesión no acredita OIDC/staging/producción; gates 0 PASS / 40 BLOCKED / 7 NOT VERIFIED, candidato no desplegable y registro vacío. Decisiones aprobadas y dependencia/tutorial D15/T1885 intactos; sin acciones externas. Objetivo full-stack activo.

---

# Architecture Decision Records

Estos ADRs separan el baseline aprobado en Gate 1 de las decisiones técnicas de arquitectura y producción que aún requieren resolución. **Ningún ADR de esta carpeta autoriza usar cuentas, servicios remotos, datos reales, gasto o despliegue.**

| ADR | Tema | Estado | Revisión requerida |
|---|---|---|---|
| [0001](./0001-local-runtime-and-production-boundary.md) | Runtime local y frontera de producción | Propuesto | Producto, ingeniería y operaciones |
| [0002](./0002-tenant-isolation.md) | Tenancy y aislamiento | Propuesto | Seguridad y arquitectura |
| [0003](./0003-identity-and-authorization.md) | Identidad, sesión y autorización | Baseline aprobado; IdP y políticas de producción pendientes | Seguridad y producto |
| [0004](./0004-documents-and-external-effects.md) | Documentos, fuentes externas y efectos públicos | Baseline aprobado; storage, scanner y proveedores pendientes | Seguridad, operaciones y producto |
| [0005](./0005-policy-extraction-pipeline.md) | Pipeline de extracción de pólizas | Propuesta local; Gate 2 requerido antes de habilitar proveedor | Seguridad, producto, operaciones y finanzas |
| [0006](./0006-platform-operator-and-support-grants.md) | Platform Operator y grants de soporte | Propuesta con límites demo; revisión de seguridad/operaciones abierta | Seguridad, arquitectura y operaciones |
| [0007](./0007-private-object-storage-provider.md) | Proveedor de almacenamiento privado | Selección aplazada; adapter y fixture de conformance pendientes | Producto/operaciones de agencia, seguridad e ingeniería |
| [0008](./0008-agency-dedicated-environments.md) | Entornos productivos dedicados por agencia | Dirección aprobada por el usuario; diseño y autorización de infraestructura pendientes | Arquitectura, seguridad, operaciones y producto |

Gate 1 se aprobó 3/3 el 2026-10-25 al nivel de baseline resumido. Fase 2 sigue abierta: modelo de entrega, jurisdicción/región, runtime/hosting, IdP, storage, retención y proveedores aún requieren ADRs detallados, evidencia y aprobación separada. Los prototipos existentes siguen siendo loopback y no son despliegue.

| [0009](./0009-shared-view-publications-and-recipient-grants.md) | Publicación explícita de configuración y grants por destinatario | Fundamento T1986 y lectura API T1987 locales; escrituras/UI pendientes | Seguridad, integración y validación del flujo; no autorización productiva |


## T1988 · Implementación local de publicación y revocación · 2026-11-13

La wave T1988 añade doce rutas para publicar vistas de Claim y Client, listar destinatarios elegibles, recuperar o cancelar un intento y consultar o revocar concesiones propias. Publicación y grants iniciales se guardan atómicamente; un destinatario inválido o una auditoría fallida revierten toda la operación. Cada entidad exige su permiso de lectura actual y Staff propio. No cambia el acceso a filas, campos personalizados ni datos de negocio.

La migración 376, con 377 en total, incorpora fences sin payload, FORCE RLS y privilegios SELECT/INSERT sin UPDATE/DELETE para ocs_app. Los nonces de creación están ligados a agencia, propietario y entidad. El replay persiste tras expirar o purgar el snapshot y devuelve el estado vigente sin reinsertar grants ni resucitar publicaciones borradas. Cancelar una creación confirmada devuelve su estado sin revocarla. El snapshot sólo conserva `{id}` y los tres eventos nuevos aceptan únicamente `{}`.

La revocación exige propietario actual, `If-Match` e `Idempotency-Key`, conserva la historia y funciona bajo hold de contenido. Una lectura autorizada mantiene su grant bloqueado hasta commit; el DELETE real espera. Tras purgar su snapshot, el estado terminal permite confirmar un reintento del mismo target; no se promete conservar el fingerprint de revocación entre targets distintos. Una nueva concesión futura debe crear otra fila.

Evidencia local vigente: H focal 11/11, contratos de autorización 58/58 y revisión integral de minimización/retención/rutas 112/112; API integral 1.356 PASS y 2 SKIP; dominio 256/256 y contratos UI 3.740/3.740. Restore: 377 migraciones, 146 tablas, 490 filas sintéticas, 128 tablas FORCE RLS, 137 políticas, 169 funciones de seguridad de app, 3.048 grants y tres entradas privadas de Storage. Hay 380 rutas totales, 345 de negocio y 366 operaciones Staff-cookie; AC14 cubre 224 rutas dinámicas, sin huecos.

El paquete local `5c62fe222f48e184c062` contiene 647 archivos, 560 de runtime; 65 pruebas de paquete y 14 tipos de worker verificados. Conserva registro productivo vacío y `not_deployable`: 47 gates, 0 PASS / 40 BLOCKED / 7 NOT VERIFIED. No hay evidencia nueva de navegador, OIDC real, staging o producción. QA heredada permanece en 362 migraciones, con sus datos y políticas intactos; se preservan 45 procesos heredados y Chrome 37. Las doce bases/runners de prueba de esta wave se eliminan. No hay commit, push, publicación, cuentas, infraestructura, comunicaciones, gasto ni extracción de clientes.

Informe: `tasks/OCS_WAVE_REPORT_2026-11-13_T1988_SHARED_VIEW_PUBLISH_REVOKE_API.md`; contrato y aceptación SP01–SP06 en `tasks/contracts/` y `tasks/acceptance/`; hashes, comandos, fallos históricos y comprobaciones en `tasks/evidence/T1988/`.

**Siguiente T1989:** reconciliar el pin vigente y cerrar edición, borrado y nuevas concesiones sobre publicaciones existentes, con versionado, permisos actuales, holds y recuperación sin resurrección. Después, SDK, interfaz y navegador. El flujo completo de compartir y la fase siguen abiertos. Las decisiones humanas aprobadas permanecen; D15 conserva su dependencia externa y el tutorial local T1885. No se requiere autorización externa para la siguiente implementación sintética local.


## T1989 · Mutaciones de publicaciones

ADR-0009 conserva copia explícita y concesiones terminales. La API de edición/borrado/regrant y recuperación durable tiene aceptación local SM01–SM06; SDK/UI/N y producción permanecen pendientes. Véase `tasks/OCS_WAVE_REPORT_2026-11-13_T1989_SHARED_VIEW_MUTATIONS_API.md`. Sin decisión humana nueva.


## T1990 · SDK de compartir

ADR-0009 conserva copia explícita, grants terminales y permisos actuales. SDK/journal local aceptado SK01–SK05; controller/UI/N y producción pendientes. Véase `tasks/OCS_WAVE_REPORT_2026-11-13_T1990_SHARED_VIEWS_SDK.md`. Sin decisión humana nueva.


## T1991 · UI de compartir

ADR-0009 se conecta a controller/panel diferidos para ambas entidades, con revisión explícita y recuperación. Evidencia local SU01–SU05; SU06/navegador y cierre de fase pendientes. Véase `tasks/OCS_WAVE_REPORT_2026-11-13_T1991_SHARED_VIEWS_UI.md`. Sin decisión humana nueva.
