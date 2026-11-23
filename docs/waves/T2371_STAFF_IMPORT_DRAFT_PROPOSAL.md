# T2371 · Propuesta revisada Staff desde CSV

Local-only · 2026-11-20 · objetivo completo activo

## Reconciliación y brecha

Antes de producto:891paquetes/68frozenT2370 exactos;2.977productos/2.981paths/1.593fuentes;HEAD/índice/modos y40destinos/7grupos preservados. Contrato previo: tasks/contracts/T2371-staff-import-draft-proposal-local.md. T2369 dejó preview real sin efectos; T2370 resolvió originalcreate/futurefence. Faltaba el consumidor Staff de selección/revisión/creación de draft y recuperación incierta. Se reutilizan requestJson/requestMutation, barrera/lease/journal y endpoints existentes. No cambios backend ni SQL. No se extraen clientes de ZIP/Airtable.

## Cambios y comportamiento

Preview transfiere copia inmutable actual ligada a filas/mapping y owner; editar/retirar invalida el traslado. Controller sin selección inicial exige filas new_candidate propias y decisión exclusiva nuevo/existente por fila. Picker sólo clientes activos: búsqueda explícita,25porpágina,cursor/IDs duplicados rechazados; contactos/customfields descartados y UUID completo visible con nombres repetidos. ClientVersion es descriptiva: backend revalida activo y captura versión actual al crear draft; no CAS nuevo de la selección.

Revisión separada muestra filas/acciones y datos autorizados; confirmar hace un único POSTdraft con nonce. `prepareImportDraftSource` mantiene preview≤256KiB y `prepareImportDraftCommand` permite≤1MiB, conforme al endpoint; el cuerpo completo incluye decisiones además de filas. Construcción/errores dentro del ciclo protegido async, no excepción síncrona fuera de control. SDK valida DTO cerrados y proyecta resumen sin items privados. Plazo total incluye caps/digest/HTTP aun con transporte que ignore abort. ES/EN, controles etiquetados, texto literal seguro, foco/teclado, Back44px/14px y cuatro anchuras de selección/revisión.

Journal `ocs.import-draft-create.v1:` guarda únicamente v/key/source/digest/role/createdAt, UUID/hash/timestamp saneados, sin CSV/filas/nombres/filename/contactos/comando. Scope por referencia auth/agencia/member/role/Storage, barrera y lease. Marcador verificado antes del efecto; retirar sólo el marcador exacto. Capacidad lectura manage/clients.read/claims.read; efectos añaden clients.write/claims.write; verifica antes/después. Committed/cancelled descartan RAM privada; uncertain conserva cuerpo sólo RAM para revisión y reintento explícito exactos. Recarga/ocultación/pérdida de rol/retirada descartan privados, preservan marker. Entrada de consulta desde historial permite originalGET sinCSV; no autoPOST. Futurefence exige revisión y lookup actual, respeta commit tardío. Unknown no prueba ausencia histórica y cierre futuro no deshace un draft ya creado. Terminar exige prueba actual committed/cancelled y sólo elimina el mismo marcador.

## Comandos, resultados y frontera de evidencia

|Comando/artefacto|Resultado vigente|Qué acredita|
|---|---|---|
|`node --test src/staff-import-draft.test.js src/staff-import-draft-view.test.js src/staff-import-preview.test.js` /draft-size-ui-green.log|122PASS:59modelo+8vista+55preview|68casos nuevos; contratos locales, no navegador|
|`npm run test:ui-contracts` /ui-full-size-current.log|7.042PASS|Suite actual, sin sumar reruns|
|`node --test server/test/family-dedicated-test-database.test.js` /dedicated-fixture-unit.log|8PASS,27registros|Aislamiento de nueva pruebaNative|
|`OCS_TEST_EVIDENCE_ROOT=tasks/evidence/T2371 OCS_TEST_FILES='["staff-import-draft-sdk-http.test.js"]' npm run test:api` /api-run-59MJ5N|6PASS|HTTPsocket/PG real con identidad sintética inyectada|
|`OCS_TEST_EVIDENCE_ROOT=tasks/evidence/T2371 OCS_TEST_FILES='["staff-import-draft-production-browser-postgres.test.js"]' npm run test:api` /api-run-cnIddD|1PASS|ChromeCookieopaca/TLS/constructor real/PG17 local; sesiónfixture, noIdP|
|`npm run verify:local-release` /release-size-current.log|67PASS/14workers offline|Importación/rechazo correcto sin composición productiva, sin llamadas externas|
|catalog-artifacts.py /artifact-final-close.log|893archives/68frozenprevios exactos|Paquete actual916payloads/177dist y todos los históricos; no publicación|

HTTP6: draft2filas con acción nueva/existente, sólo staging; socket201 entregado502 y recovery tras reload sin RAM/resend; pérdida de rol postcommit y recuperación tras autoridad restaurada; unknown con reintento explícito sólo del cuerpo RAM exacto; reload sinRAM→futurefence y latecreate409;94filas con preview239.364bytes y create264.056bytes pasan HTTPactual dentro1MiB. Ocho tablas ajenas exactas; acción nuevo sólo programa creación futura, no crea clientes/claims.

NativecnIddD:CSV→preview→propuesta real; ninguna escritura antes de confirmación;26clientes homónimos/25+1páginas/UUIDexplícito/contactos minimizados. Enter revisión/confirmar y foco resultado,ESEN sinIO ni pérdida de selección. Selección y revisión a320/768/1024/1440, etiquetas/nooverflow/controles44px14px. Create201entregado502→reload→consultaroriginal→terminar sinresend. Segundo comando descartado antes de admisión503→cierre futuro→terminar sinbatch. Tercero201retenido mientrasAdmin→Assistant: retiro privado ymarker conservado; restaurarAdmin/reload recupera original sinreenviar. Opciones200retenidas al salir jamás publican datos enraíz retirada. Sólo2drafts(2+1items),2originalescommitted/1futurecancelled;8tablas clients/claims/properties/policyholders/tasks/approval_requests/import_source_records/documents exactas. Sin submit/approve/apply/reverse, privadosCSV enStorage, errores de página, proveedores ni red externa. El único staging observado es el borrador de importación local; no es un entorno staging desplegado.94filas probado porHTTP, no por navegador.

Inspección visual de capturas finales de selección/UUIDcliente/revisión/confirmación conservadas junto al Native. Mejoras reales tras inspección:UUIDcompleto envuelto en móvil yBack legible44px/14px. `dist`177archivos exactos entreNativecnIddD y paquete8022050163c29c723bc0.

## Evidencia retenida sin repetir

937serverruntime/576schema-backupDB/128dominio-dependencias-release/37finanzas yassertionAPIcentral byteexactos aT2370;2.967productos ajenos exactos. Por eso coreT2370 sigue650/648PASS/2SKIP/556operaciones/529Staff;batchoriginal673/671PASS/2SKIP. Restore478T2370 conserva232tablas/903filassintéticas/15privados/3originalesimport yHTTPloopback posterior; aquí no nuevo restore niUIpostrestore. Admin3dd6c2d45f09637f6d43/497/478tenant+10CP+9scripts exacto. No se presenta evidencia retenida como ejecución actual.

## Fallos observados e hipótesis de repetición

Primer modelo falló al parsear por corchete extra enfixture; corregido antes deejecutar casos. NativeZWdIQu falló antes deChrome por emailfixture duplicado; corregidos26emails sintéticos únicos preservando nombres iguales. NativezHgU8E completó acciones pero elassertionfinal deStorage prohibía clavegenérica customerName usada porconfigdemo heredada; se precisó a valores sintéticos privados, manteniendo verificación cerrada del marcador. Sourceproof falló por inversor connewline incorrecto deltest añadido; sólo verificador corregido. No fallos pendientes ni cambios de permisos para hacer pasar fixtures.

La inspección de límites descubrió previewválido94filas239364bytes con comando264056bytes. REDdraft-create-size-red.log59/58PASS/1FAIL: límiteSDKincorrecto256KiB y excepción síncrona deprepare. Corregido a1MiB para comando, preservando preview256KiB y captura dentrodelrun autorizado. Hipótesis nueva: elcreateválido grande debe pasar sin escapar delcontrol. Modelo59PASS/HTTP6/UI7042/NativecnIddD actuales confirman. Pruebas previas HTTP5/UI7040→7041/NativeJKxeaj se conservan, no se suman. Provisional9b296fc159550d02e4a0 inmutable quedó sustituido; paquete final8022050163c29c723bc0 vinculado al últimoNative. Repetir release/catalog valida bytes nuevos tras ese cambio, no otro caso funcional.

## Auditoría de criterios de esta slice

|Criterio|Evidencia|Resultado local|
|---|---|---|
|Reconciliar alcance/trabajo anterior|baseline891/68frozen/auditoría40destinos|PASS|
|Transferencia vigente/filas/cliente explícitos|59modelo/8vista/previewtransfer/HTTP/Native|PASS|
|Privacidad/owner/capacidades/plazo|contratos/retiro200/rolpostcommit/marker cerrado|PASS|
|Crear sólo draft revisado|Native2drafts/8tablas exactas/HTTP94filas|PASS|
|Incertidumbre sin reenvío automático|socket201→502/reloadGET/lease/retryRAM/futurefence|PASS|
|Interfaz accesible e idiomas|4anchuras selección+revisión/Enter/foco/ESEN/capturas|PASS local|
|Artefactos/docs/evidencia aislados|893archives/177dist/8docs ignorados/HEADíndicemodos|PASS|
|35integral/fase/stagingdesplegado/producción|lifecycle/customfields/masivo y gates pendientes|NO CERRADO|

## Límites y siguiente brecha

Sólo ClaimWizardCSV explícito y candidatos nuevos delpreview autorizado; no conector. Nuevocliente enreview no autoriza aplicación posterior. No sourceVersionCAS cliente inventado. No nueva capa de backend/SQL ni aprobación financiera/fuente/IdP/reloj. Próxima wave debe reconciliar submit/cancel/independentreviewer/apply/reverse existentes antes deimplementar consumidor Staff; customfields dinámicos yCSVmasivo siguen enplan. No cerrar módulo/fase/objetivo por esta slice.

2.986productos/2.990paths/1.596fuentes,10previosmodificados/9nuevos/2.967ajenos exactos;8docs ignorados yfuera depublicpayloads;matriz sóloevidencia35/39filas yprimeras6celdas40 intactas. Gates0PASS/40BLOCKED/7NOT_VERIFIED, composiciónvacía/issuerMitigationprivadosincomponer. Cuatro decisiones aprobadas yD14–19/tutorialesT2361/D15/D16 conservados. Sincommit/push/Pages/publicación/cuentas/proveedores/infraestructuraexterna/comunicaciones/gastos/clientesreales. Objetivoactivo;sin evidencia productiva.
