# T2372 · Revisión completa de lotes guardados en Staff

Local-only · 2026-11-20 · objetivo completo activo

## Reconciliación y brecha real

Antes deproducto:893archives completos/102frozenT2371 exactos;2.986productos/2.990paths/1.596fuentes,HEAD/índice/modos y40criterios/7grupos preservados. T2371 creó draftrevisado desdepreview, pero listadoStaff minimizaba staging y no ofrecía ver filas guardadas al requester o alAdmin independiente que luego decidirá. GETbatch ya existe. Se reutiliza transporteCookie/controlador/estilos/idioma dellector; noendpoint nuevo, schema ni permisos nuevos. Contrato previo:tasks/contracts/T2372-staff-import-batch-review-local.md.

La reconciliación delbackend aclara que `decision:approve` aplica todos losefectos atómicamente dentro dela decisión. No existe una etapa posterior deapply para estetipo delote. Submit/cancel son requesteronly conIf-Match ymanage;decision exige manage+clients.write+claims.write,pendingy otroprincipal;reverse tieneeligibility/reason yguardas propios. Esta wave cubre larevisión persistida necesaria, no deja botones demutación simulados ni declara lifecycle completado. Mapa exacto y siguiente acción:tasks/evidence/T2372/next-staff-lifecycle-reconciliation.json.

## Cambios

Nuevo proyector tipado `staff-import-batch-review.js`: referencia cerrada aUUID/source/sourceMode/version/createdBy/itemCount desde resumen validado; una lectura actual puedetener versión mayor peronoregresiva, sin cambiar identidades/count. DTOcerrado≤2MiB/100filas/50customfields porentidad/100versiones deschema/10holders, sintruncar. Draftypending exigen todaslasitems; terminalessólo[] para noreintroducir stagingretirado. SourceRefúnica,decisióncreate_new/match_existing/legacyneeds_review coherenteconmatch,UUID+versióncapturada, stringsacotados,fechasválidas, customfields finitosstring/number/boolean ycopiaprofunda congelada. No etiquetasdeesquema inventadas nisilenciarfalse/0. SDK valida selector antes detransporte yusa sóloGET `/v1/import-center/batches/:id`,conabort/deadline existentey respuesta validada.

Controller sóloacepta filaoriginal poseída delresultado actual. Retira reviewantes deleer, previas/posteriorescapsStaff manage/clients.read/claims.read yownerporreferencia auth/agencia/member/role; plazo totalincluyecaps yHTTP auncontransportesinabort. ElbackendGETexistente exige manage;esepermiso permaneceAdminonly yesteconsumidor conservaademássus3capslectoras. No se afirma queelbackend añadiónuevosrequisitos. Compararversiones no mezcla fila antigua ydetalle nuevo: laUI muestra snapshotactualcompleto yavisóversionmayor. Cambiardemodo/filtros/query/eligibility/hide/error/dispose descarta review;200tardío noretieneprivados. NoStorage,nonce,journal ni nuevaswrites.

Nuevo rendererdetallado integradoenlectorexistente: estado/UUID/source/mode/count/requester/reviewer/fechasUTC;filasguardadas con sourceVersion declarada, accióncliente,UUID/versióncapturada, property/claim/holders/Mortgage ycustomfieldkeysvalores;fieldVersions explícitas sinpresuponerlabelsvigentes. Legacyneeds_review aclara cancelar/recrear antesdeenviar. Terminal explica ausencia deitems yofrece lineage delimitadoalbatch real. Cerrar elimina detalle;refrescar vuelveaserver. ESEN/textContentliteral/Enter/foco/44px14px/32076810241440. CSSsólo2reglas scoped: gruposcongap ylista sinindentado. Capturas con scroll enpanel muestranfilas,Mortgage,0/falseyUUIDcompleto.

## Comandos y evidencia actual

|Comando|Resultado vigente|Alcance probado|
|---|---|---|
|`node --test src/staff-import-batch-review.test.js src/staff-import-batch-review-view.test.js src/staff-import-center.test.js src/staff-import-center-view.test.js`|79PASS /review-focal-current.log|31nuevos:26modelo+5DOM;48lectorprevios|
|`npm run test:ui-contracts`|7.073PASS /ui-full-visual-current.log|Suite actual, no sumar reruns|
|`node --test server/test/family-dedicated-test-database.test.js`|8PASS/28registros|NuevoNative aislado|
|`OCS_TEST_EVIDENCE_ROOT=tasks/evidence/T2372 OCS_TEST_FILES='["staff-import-batch-review-http.test.js"]' npm run test:api`|3PASS EtYdZN|SocketHTTP/PG reales, identidad sintética inyectada|
|`OCS_TEST_EVIDENCE_ROOT=tasks/evidence/T2372 OCS_TEST_FILES='["staff-import-batch-review-production-browser-postgres.test.js"]' npm run test:api`|1PASS kdMmAk /review-native-final.log|ChromeCookieopaca/TLS/constructorreal/PG17 locales, noIdP|
|`npm run verify:local-release`|67PASS/14offline /release-visual-current.log|98ba0df4ded4f1359e22/916runtime/177dist;rechazocomposiciónvacía|
|catalog-artifacts.py|895archives/102frozenT2371exactos|2candidatosnuevos:provisional+final;Adminsin cambios|

HTTP3: consumidorfactory/controller reallee draftpersistido;fixture envía submitconendpointreal yrelee pendingv2 sobrelistadov1, aviso changed;fixturecancela porendpointreal ydetalleterminal noexponeitems. Laslecturas noalteran8tablas enningúnsnapshot yelwire delconsumidor sóloGET. OtroAdmin lee customfieldsbooleanfalse/number0/texto,Mortgagepersistidos enfixtures sintéticos sin decidir. Retiroderol impideGETdetalle antesdeI/O yborra privadoprevio;404UUIDausente y403Assistantactual. No prueba nueva de mappingintake/customfieldvalidation: camposadicionales delrender seprepararon directamenteenfixtureSQL local, explicitadopara noatribuir esa semántica alconsumidor.

NativekdMmAk: productorfixturecreabatch yenvíapending porAPI real;seprepara metadatafixtureMortgage/customfields yclienteexistenteconUUID+versión realpara cubrirrendercompleto. Staffprincipal distinto decreatedBy leeactualpending ynoaprueba. Summarynopublicaprivados;Enter abre detallecon focoresultado, nombres yholdersconHTMLsetexto literal(sinb/img/scriptDOM),clasecliente/UUID/versión,typed0/false yMortgagevisibles. IdiomasESENnocausanIO.4anchuras sinoverflow/controles44px14px, capturas generales ydelpanelconscroll defila/Mortgage/campos. Appliedterminalsinitems→lineageactualscoped1registro. Respuestadetalle200retenida mientrasroldesciende: privadoretirado tanto sihaymensajedenegado como sishellretira raíz entera;si sedesconecta,raízantiguavacía. Otro200retenidoalvolverhome jamásrepublica yrootantiguodesconectadovacío.8tablas import_batches/import_source_records/claims/clients/properties/policyholders/tasks/approval_requests exactas duranteconsultas; todos requestsimportGET,0providers/externals/pageerrors ysinvaloressintéticosprivadosenStorage. No entorno stagingdesplegado niprueba deIdPreal.

Revisiónvisualmanual definalkdMmAk row320/fields1440 ycapturasprevias confirmó texto literal/UUIDenvuelto,espaciado,titulares,Mortgagey0/falselegibles. Hashes envisual-review.json. Todos177dist deeseNative exactos alcandidato final.

## Evidencia retenida

937serverruntime/576schema-backupDB/128dominio-deps-release/37finanzas/APIcentral exactos aT2371/T2370;2.980productosanterioresajenos exactos. CoreT2370:650/648PASS/2SKIP/556operaciones/529Staff,batch673/671PASS/2SKIP. RestorecanonicalT2370SQL478/232tablas/903filassintéticas/15privados/3originalesimport yHTTPloopbacktrasrestore preservados porhash. Ningunanuevaejecucióncore/restore niUIpostrestore. Admin3dd6c2d45f09637f6d43/497,478tenant+10CP+9scripts igual. No se repiteevidenciavigentesinhipótesis.

## Fallos y repeticiones explicadas

- Native4UoU8Nfalló porassertidioma inmediatamente trasclick antesdelcambiolocalasync. Fixtureahoraespera título traducido antesdeverificarlang ysinIO. PthKAV1PASS confirmaelcasofuncional previoalCSSfinal.
- Inspecciónvisual mostródetalleconbloquesmuyjuntos ycaptura fullpage sinfilasdelpanel desplazable. Seañadió sóloCSSscopedgap/listado ycapturasviewport conscroll real. Se repitieron build/UI/Native/release paravalidarlosbytesactuales. Provisionala7dcb8f48cfb8b74609dseinmutabilizó yconservó;final98ba0df4ded4f1359e22losustituye.
- NativeQHgBgOfalló porque esperabamensajedeerrorenunrootqueelshellhabíaretiradocompletamentealactualizarrol. Laaserciónfinalahoraexigeretirosinprivados: sirootconectado,finbusy/error;sirootdesconectado,textoexactamentevacío. No se exigecontenerdatosnilacontinuidaddeunownerretirado. ActualkdMmAk1PASSconestilo/capturasfinales. No cambiosproducto por fixturedeidioma/rol.
- UIprimera7073PASS yactual7073PASS no soncasosnuevosduplicados. HTTP3PASS no se repitió: cambiosposterioressóloCSS/fixtureNative,fuentescontrolador/SDK exactas aesa ejecución. Logsdefallosconservados,no pendientes.

## Auditoría de slice, límites y próximo paso

|Criterio|Evidencia|Estado local|
|---|---|---|
|Estado/alcanceactualreconciliado|893preflight/102frozen/40destinos7grupos|PASS|
|Revisióncompletapersistidaactual|DTOclosed/bounds/fullitems/HTTPdraftpendingterminal|PASS|
|Owner/caps/deadline/retiro|modelonegativos/HTTPdenial/Nativeheld200|PASS|
|Cliente/Mortgage/customfieldslegibles|DOMliteral/NativeUUIDversion/false0/Mortgage/capturas|PASS render;intakefixture|
|Noescrituras/lineageactual|HTTP+Native8tablasexactas/GETsólo|PASS|
|ESEN/teclado/foco/cuatroanchuras|NativekdMmAk yDOM5|PASS local|
|Artefactos/docsaislados|916runtime177dist/895archives/8docsignorados|PASS|
|LifecycleStaff/35integral/fase/staging/producción|submit/cancel/approve-rejectaplicaatómicamente/reverse/customfieldsmasivo pendientes|NO CERRADO|

Siguiente: implementarconsumidorStaff delifecycleusandolarevisiónactualcompleta. Journalmetadata yIf-Match: currentstatus no prueba nonceoriginal;versiónestrictamenteavanzadacierraadmisiónfuturadeoldIfMatch,misma versiónsolanopruebaausenciaocierre. Auditarconcomandosretenidosracesantesdeofrecerforget/retry;noañadirreceiptsespeculativos. Principalrequester/reviewerdistintos,no compararmembershipUUID comousuario. PreservarreglaMortgage yprecondicionesclient/customschema alapproval. CustomfieldCSVmappingdinámico/masivo ycriteriosintegrales permanencenabiertos.

6archivospreviosmodificados/7nuevos;2.993productos/2.997paths/1.599fuentes.8docs ignorados/fuerapublicpayloads,HEADíndicemodosheredados intactos;matrizsóloevidencia35/39filas yprimeras6celdas40exactas. Gates0PASS/40BLOCKED/7NOT_VERIFIED,composiciónvacía/issuerMitigationprivadosincomponer. D14–19/tutorialesT2361/D15/D16 ycuatrodecisiones aprobadas conservados. Sincommit/push/Pages/publicación/cuentas/proveedores/infraestructuraexterna/comunicaciones/gastos/clientesreales. Objetivoactivo;no cierredefase/módulo.
