# T2370 · Creación original de propuestas y recuperación sin reejecución

Local-only · 2026-11-20 · objetivo completo activo

## Reconciliación y brecha real

Antes de producto se verificaron889paquetes/71frozenT2369,2.973productos/2.977paths/1.590fuentes, HEAD/índice/modos y auditoría40destinos/7grupos. T2369 implementó CSV/mapping/preview sin efectos y dejó pendiente proponer lotes con recuperación de resultado incierto. Contrato previo:tasks/contracts/T2370-import-batch-original-create-local.md. La búsqueda previa encontró idempotentTx/advisorylocks/authorize/audit y patrones de resultados duraderos existentes; se reutilizan. El engine agency-draft genérico no conserva ownerMembership original ni lookup independiente del objeto actual, así que no se amplió artificialmente para este contrato. Se añadió sólo el adaptador import-create y su tabla.

`/batches/reconcile` reporta coincidencias porsourceRecordId/status, no el nonce original ni cierre futuro. Se reprodujo un fallo concreto: crearA,cancelarlo,purgar snapshot,repetir misma clave creabaB. RED VVHxRS2/0PASS/2FAIL confirma nueva identidad y falta de endpoints; GREENjcTqjK2PASS confirma que ahora vuelveA cancelado sin crear otro. Este cambio es requisito para efectos Staff, no cierre de la interfaz completa ni de35/fase.

## Cambios

Migración nueva478_import_batch_creation_intents.sql; las477 anteriores son byteexactas. Guarda agency/actor/ownerMembership/source/keyhash/state/requesthash/batchUUID/status201/createdAt, sin CSV/filas/nombres/nonce crudo ni snapshot. Committed exige hash/UUID/status201 noNULL; cancelled los exigeNULL. FORCE RLS actor/tenant ySELECT/INSERT paraocs_app, UPDATE/DELETE denegados; sin FK al batch, TTL ni purga independiente. Se clasifica import_staging, manteniendo evidencia aunque el batch desaparezca. Audit import_batch.creation_fenced sólo acepta{}, sin identificadores privados ni comandos. RegistrySQL/JS y clasificación persistente verificadas.

GET `/v1/import-center/batch-creation-intent?source=…` con claveoriginal enIdempotency-Key yPOST `/v1/import-center/batch-creation-intent/cancel` body{source}. DTOcerrado{source,state,batchId}; statesunknown/legacy/committed/cancelled yUUID sólo committed. GETrequiere manage/clients.read/claims.read; cancelrequiere manage/clients.write/claims.write bajo locks actuales. Actor/member/agency/source ligados; los nonce se serializan exactamente con import-batch.create. Un actor distinto/tenant no recibe prueba ajena; cambio de membership no adopta automáticamente el comando anterior. Una clave queda consumida entre orígenes de la misma operación.

POSTcreate existente ahora consulta original/futurefence antes del efecto y sella en la misma transacción de creación. Committed sintetiza un replay del UUID original: hash diferente409,memberdistinto404/source409; con permisos actuales devuelve la proyección actual autorizada del original, no una fotografía antigua ni otraejecución. Tras cancelarA o crearB con la misma fuente, la claveA devuelveA cancelado y no tocaB. SiA ya no existe, lookup conserva el UUIDperoPOSTreplay404, sin recrearlo. Legacy con snapshotlegible exige replay exacto, validación actual de source/createdBy/hash y autoridad antes de añadir metadata duradera bajo membership actual. Eso no acredita el membership histórico original. No hay backfill inventado ni reconstrucción de comandos pre-migración cuyos snapshots ya se purgaron.

Cancelled cierra ejecuciones futuras, jamás cancela/deshace un lote existente ni prueba que no hubo efecto histórico. Unknown sólo significa ausencia de prueba actual. El lookupCommitted acredita creación original, no aprobación, estado actual o autorización de nuevas acciones. RecoverydeUI debe conservar estas distinciones, leer el batch actual por separado y no autosubmit/reintentar al recargar.

## Validación actual y comandos

- `OCS_TEST_EVIDENCE_ROOT=tasks/evidence/T2370 OCS_TEST_FILES='["import-batch-creation-intent-http.test.js","api.test.js","production-database-pool.test.js","administrative-schema-artifact.test.js"]' npm run test:api`:4I57mK673tests/671PASS/2SKIP/0FAIL, sin filtros por nombre ymanifiesto terminal completo. APIcentral650/648PASS/2SKIP,556operaciones/529Staff; nuevos positivos metadata/fence/esquema y assertionssinrutasfaltantes ni mismatches. Poolproductivo y artifactAdmin aplican esquema actual en DBdescartables.
-12casosHTTP originales: purga/cancelación/ABA; lookupminimizado; originalausente sinresurrección; hash/source; legacyno-fence→exactreplay; rol/membership/actor/tenant; FORCE RLS e inmutabilidad; NULLstatus rechazado; doscontencionesadvisory PostgreSQL verificadas conpg_locks, en ambos órdenes; socketreal201entregado502 conrecuperación después de cancelar/purgar. Se conserva hechos/audits/ledger enreplay. Identidad sintética inyectada en estos endpoints, noCookie real ni IdP.
- `node --test server/test/audit-changes.test.js server/test/persistence-inventory.test.js`:99PASS actual; metadatafencevacía yparidadregistrySQL478/mapeoimport_staging completos.
- `node scripts/package-administrative-schema.mjs`:Admin3dd6c2d45f09637f6d43/497archivos,478tenant+10control-plane+9scripts. SQL478 empaquetado hash exacto alactual, sin aplicar a servicios externos.
- `npm run db:backup:rehearsal`: actualcanonical-restore-socket-key-only.log PASS,2clustersdescartables separados/credenciales independientes/backupcifrado,478migraciones/21rolesy markers/232tablas/903filassintéticas/214FORCERLS/225políticas/288funcionesApp/4439grants/15entradasprivadas concontenido/modos exactos. BaselineDB/catalog antes deauditsfuncionales trasrestaurar. Nuevo seed: originalA cancelado, replacementBdraft yfuturefenceC;3originales(2committed/1cancelled)/4audits, snapshotscreate purgados antes del backup. Trasrestore usa servidor real loopback+fetch para3lookup y3POSTreplay: A siguecancelado,Bdraftsinmodificar,C409; actorRLS ymetadata sinCSV. Las filas/audits/resultados son exactos antes/después de estas recuperaciones. Estos HTTP reales aúnusan identidad sintética inyectada; no IdP niCookie productiva. También preserva5originales financieros previos ylos demás criterioscanonical. Facts en tasks/evidence/T2370/canonical-restore-facts.json.
- `npm run verify:local-release`:67contratosPASS/14workersoffline sinintentosexternos/rechazo correcto decomposiciónvacía. Runtime74f32fe0cd80cd3898fc/915archivos/176dist. La receta local de ensayo/seed no forma parte del runtime, pero SQL478 yadaptadororiginal sí.891paquetes completos(2nuevos runtime/Admin) y71frozenT2369 exactos.

No se repiten UI/Native:1394fuentesfrontend y176dist son exactos aT2369, cuyo6974UI yNativeCSVCookie/TLS/cuatroanchuras se retienen. Tampoco se presenta aquel Native como prueba de los endpoints nuevos ni de propuestas aúnnohabilitadas. No hay nuevaUIStaff de creación enesta wave.

## Fallos y repeticiones

-RED2VVHxRS falló como se esperaba porduplicación deoriginal ymetadataausente;GREEN2jcTqjKPASS. No se ocultó el comportamiento previo.
-LpQvXM3/2PASS/1FAIL detectó que unCHECK podía aceptarNULLstatus porlógicaSQL de3valores. Añadido IS NOT NULL explícito en migración nueva478 antes del empaquetado yrestoreactual; eltestconstraint actualPASS. No se editaron migracionesanteriores.
-zoySLq12/10PASS/2FAIL: fixturecompartido no teníaclaveadmin-b, se corrigió a reviewerAdmin ya creado porfixture; no ampliación de roles ni grants. Dosraces reales ylos demás10casos ya pasaron; actual12PASS dentro del batch673.
-99estáticosprimerintento98PASS/1FAIL: paridadSQL/JS detectó que faltaba incluir evento478 enla extracción revisada de tests. Se añadió lectura exacta demigración/evento yexigencia{}, actual99PASS; no se aflojó allowlist.
-GeneradorOpenAPI tuvo un cierredeobjeto faltante y falló antes deescribir; corregido antes delcoreactual556. Evidencia observada acotada en observed-local-generator-errors.json.
-Primerrestore478 pasó con rutas in-process. Para cumplir también fronteraHTTP se repitió conservidorloopback; detectó que elfixture pasaba elbodydecreación aGET. Fetchlo rechazó antes deIO, no fue fallo delservicio ni corrupción deDB. Se corrigió sólofixture: lookupenvíakey/origen sinbody. Rerun actualSocketPASS; la hipótesis nueva fue transportereal trasrestore. No se suman estasrepeticiones como criterios/casosnuevos. Logs deambosensayos yfallo quedanconservados; no se vuelvea correr core porque el cambioafectó sólo al seed local noimportado porAPI.

## Auditoría de criterios de la slice

|Criterio|Evidencia vigente|Resultado local|
|---|---|---|
|Reconciliación/40destinos|889preflight/71frozen/baseline2973/auditoría40filas|PASS|
|Fallooriginal demostrado|RED2 yreplayoriginal trascancel/purge|PASS|
|Metadataoriginal/futurefence/noCSV|478constraints/RLS/HTTP12/2races/empty audit|PASS|
|No reejecución/aislamiento|A/B/missing original/body/source/member/tenant/lostACK|PASS|
|APIcontrato yschemaactual|673/671PASS/2SKIP,556/529Staff,99estáticos|PASS|
|Restorefuncional|478/3originales/servidorHTTPloopback/factsexactos|PASS|
|Artefactos/docs aislados|915runtime/497Admin/891archives/8docs ignorados|PASS|
|UIpropuestas/35completo/staging/producción|Seleccióncliente/filas/journal/submit/approval/apply/reverse/customfields/masivo pendientes|NO CERRADO|

## Límites y siguiente paso

Recuperación pornonce no sustituye revisión deCSV/filas/cliente ni autoriza aprobaciones. Las decisiones aprobadas (agencia dedicada, canales verificados elegidos porcliente, reglaMortgage yGate1) yD14–19/tutorialesT2361/D15/D16 conservados. No se abreZIP/Airtable ni se extraen clientes. No staging/producción, conexión de cuentas/proveedores/IdP ni infraestructura externa. Sin commit/push/Pages/publicación/comunicaciones/gastos.

Siguiente: implementar propuestaStaff desdepreview con selección explícita de filas/acción de cliente, revisión ymarcador sinCSV ni nombres antes del POST; recuperación original/futurefence sin reenviar automáticamente trasreload, con retiro porowner/rol. Después completar customfields/masivo/submit/cancel yreviewerindependiente/apply/reverse contra contratos existentes. El alcance original40destinos/7grupos permanece abierto.

7archivos anterioresmodificados/4nuevos,2.977productos/2.981paths/1.593fuentes;2.966ajenos exactos.477migraciones previas/1394frontend/37finanzas exactos, inversión delappcomún preserva todoslosdemásflujos. Sólo evidencia35 ampliada/39filas restantes yprimeras6celdas40 exactas;HEAD/índice/modos y8docs ignorados. Gates0PASS/40BLOCKED/7NOT_VERIFIED,composiciónvacía/issuerMitigationprivadosincomponer. No cierre demódulo/fase/objetivo.
