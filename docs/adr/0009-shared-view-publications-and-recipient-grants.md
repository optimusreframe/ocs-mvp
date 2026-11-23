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

# ADR-0009 · Publicaciones de vistas y concesiones por destinatario

Estado: decisión técnica local T1986, API hasta T1989, SDK/journal T1990 y UI/controller local T1991. SU06/navegador y cierre de fase pendientes; sin evidencia productiva nueva ni cambio de decisiones humanas aprobadas.

Una preferencia personal conserva su propietario y privacidad. Compartir será una acción explícita que crea una publicación separada de nombre/configuración. No se publica automáticamente al guardar preferencias ni se mantienen vínculos vivos que puedan revelar cambios privados posteriores. La futura UI explicará y confirmará esta copia; borrar una preferencia no revoca una publicación independiente.

La configuración se guarda en staff_shared_views; las concesiones por persona en staff_shared_view_grants. Ambas tablas tienen FORCE RLS y agencia/propietario/entidad verificados. El destinatario debe ser una membresía activa de la misma agencia y conservar el permiso de lectura correspondiente. Un Admin ajeno, soporte, partner o portal no obtiene acceso por administrar la agencia. El propietario también debe conservar identidad/membresía/capability activas. Aplicar una vista deberá releer datos y metadata con permisos actuales del destinatario; no se almacenan resultados ni se copian permisos del propietario.

La clase de retención staff_shared_view comprende configuración y metadata de ACL. Un hold bloquea cambios de contenido y su borrado lógico. Una revocación de acceso conserva la fila de concesión y sigue permitida bajo hold. No se fija plazo legal ni se activa purge genérico. Las concesiones revocadas son historia terminal: una concesión posterior debe ser una fila/acción nueva, sin resucitar una anterior ni sobreescribir su evidencia.

Alternativas descartadas: ampliar RLS de las preferencias personales (mezcla privacidad y publicación), enlazar automáticamente contenido privado cambiante (exposición involuntaria), meter ACL en un array mutable de configuración (hold bloquearía revocación o borraría metadata), o usar role-wide sharing por defecto (audiencia implícita). La elección conserva configuración explícita y concesiones individualizadas, con límites y cuotas concurrentes.

El fundamento T1986 se implementó sin rutas; T1987–T1989 integran la API local. Antes de cerrar UI se requieren recorridos completos de API con actor/sesión/membresía/cap locks, validación de destinatarios sin enumeración, proyección minimizada sin ACL ajena, idempotencia/replay y recuperación de alta/fence durables, ETag/version, auditoría sin contenido sensible, clasificación de capabilities y OpenAPI. La revocación del grant deberá invalidar lecturas nuevas incluso si hay un hold. Se auditará el flujo completo; un foundation SQL verde no equivale a compartir funcional ni a producción lista.

## Progreso T1987

Cuatro GET de lista/detalle Claim/Client ya usan Staff/cap actuales y lockfunction booleana acotada, sin ampliar RLS de receptor. La lectura de configuración no concede filas ni campos. Focal7,API1332+2SKIP,contratos58 yrestore376/145/488 son locales. Publicación/edición/revocación y recuperación durable permanecen pendientes de API; SDK/UI/N siguen después. Véase contratoSR01–06 y reporteT1987. No se cambia la decisión de publicación explícita ni se activa producción.


## T1988 · Implementación local de publicación y revocación · 2026-11-13

La wave T1988 añade doce rutas para publicar vistas de Claim y Client, listar destinatarios elegibles, recuperar o cancelar un intento y consultar o revocar concesiones propias. Publicación y grants iniciales se guardan atómicamente; un destinatario inválido o una auditoría fallida revierten toda la operación. Cada entidad exige su permiso de lectura actual y Staff propio. No cambia el acceso a filas, campos personalizados ni datos de negocio.

La migración 376, con 377 en total, incorpora fences sin payload, FORCE RLS y privilegios SELECT/INSERT sin UPDATE/DELETE para ocs_app. Los nonces de creación están ligados a agencia, propietario y entidad. El replay persiste tras expirar o purgar el snapshot y devuelve el estado vigente sin reinsertar grants ni resucitar publicaciones borradas. Cancelar una creación confirmada devuelve su estado sin revocarla. El snapshot sólo conserva `{id}` y los tres eventos nuevos aceptan únicamente `{}`.

La revocación exige propietario actual, `If-Match` e `Idempotency-Key`, conserva la historia y funciona bajo hold de contenido. Una lectura autorizada mantiene su grant bloqueado hasta commit; el DELETE real espera. Tras purgar su snapshot, el estado terminal permite confirmar un reintento del mismo target; no se promete conservar el fingerprint de revocación entre targets distintos. Una nueva concesión futura debe crear otra fila.

Evidencia local vigente: H focal 11/11, contratos de autorización 58/58 y revisión integral de minimización/retención/rutas 112/112; API integral 1.356 PASS y 2 SKIP; dominio 256/256 y contratos UI 3.740/3.740. Restore: 377 migraciones, 146 tablas, 490 filas sintéticas, 128 tablas FORCE RLS, 137 políticas, 169 funciones de seguridad de app, 3.048 grants y tres entradas privadas de Storage. Hay 380 rutas totales, 345 de negocio y 366 operaciones Staff-cookie; AC14 cubre 224 rutas dinámicas, sin huecos.

El paquete local `5c62fe222f48e184c062` contiene 647 archivos, 560 de runtime; 65 pruebas de paquete y 14 tipos de worker verificados. Conserva registro productivo vacío y `not_deployable`: 47 gates, 0 PASS / 40 BLOCKED / 7 NOT VERIFIED. No hay evidencia nueva de navegador, OIDC real, staging o producción. QA heredada permanece en 362 migraciones, con sus datos y políticas intactos; se preservan 45 procesos heredados y Chrome 37. Las doce bases/runners de prueba de esta wave se eliminan. No hay commit, push, publicación, cuentas, infraestructura, comunicaciones, gasto ni extracción de clientes.

Informe: `tasks/OCS_WAVE_REPORT_2026-11-13_T1988_SHARED_VIEW_PUBLISH_REVOKE_API.md`; contrato y aceptación SP01–SP06 en `tasks/contracts/` y `tasks/acceptance/`; hashes, comandos, fallos históricos y comprobaciones en `tasks/evidence/T1988/`.

**Siguiente T1989:** reconciliar el pin vigente y cerrar edición, borrado y nuevas concesiones sobre publicaciones existentes, con versionado, permisos actuales, holds y recuperación sin resurrección. Después, SDK, interfaz y navegador. El flujo completo de compartir y la fase siguen abiertos. Las decisiones humanas aprobadas permanecen; D15 conserva su dependencia externa y el tutorial local T1885. No se requiere autorización externa para la siguiente implementación sintética local.


## T1989 · Contenido y regrant

Edición/borrado exigen ETag y respetan hold; tombstone conserva historia. El regrant crea otra fila y un recibo/fence durable por padre, sin payload de destinatario. Metadata aditiva y revocación permanecen permitidas bajo hold. If-Match de grant protege contenido; cuota y unicidad se bloquean aparte. SDK/UI/N siguen pendientes. Evidencia y aceptación SM01–SM06: `tasks/OCS_WAVE_REPORT_2026-11-13_T1989_SHARED_VIEW_MUTATIONS_API.md`.


## T1990 · SDK y journal opaco

Factory lazy de trece operaciones por entidad, DTO/ETags estrictos y keys explícitas sin retry oculto. Journal de cinco campos técnicos, scope entidad/agencia/membresía/padre y cuerpo sólo en memoria. H HTTP real confirma ACK perdido/replay, intents y autoridad actual. Controller/interfaz deben implementar copia revisable y recuperación sin POST ciego; navegador sigue pendiente. Evidencia SK01–SK05: `tasks/OCS_WAVE_REPORT_2026-11-13_T1990_SHARED_VIEWS_SDK.md`.


## T1991 · Copia revisable e integración UI

Controller/panel diferidos para Claim/Client, preview independiente, selección de destinatarios, recuperación con markers y cuerpos sólo en memoria. Aplicación relee permisos/catálogo/filas mediante loaders actuales. Corrección probada de owned/received. Contratos/H son locales; SU06 requiere navegador antes de cerrar fase. Evidencia: `tasks/OCS_WAVE_REPORT_2026-11-13_T1991_SHARED_VIEWS_UI.md`.
