# Templates: hechos de escritura durables antes de habilitar escritor staff

Estado: decisión técnica local de implementaciónT2107; no nueva aprobación humana ni autorización de producción.

Contexto: el scope21 exige edición/mapeos/versionado. CRUD de templates ya era idempotente mientras existía el snapshot; baselineT2107 mostró duplicado create después de purga. Habilitar UI con retries sólo en memoria dejaría incertidumbre/duplicados al recargar.

Decisión: misma semántica que Workflow, con tabla propia actor/agency y hechos append-only mínimos, advisorylock igual a CRUD, consulta/fence y promoción legacy sólo por replay exacto. Extraer el resolver/primitivas compartidos a motor con dos configuraciones estáticas(Workflow/Template), manteniendo wrapper/export/operaciones previos. No permitir configuración de identificadores por request ni inferir soporte para Automation uotroscomandos. Schema compartido cerrado, rutas/capability/eventos/tablas independientes.

Alternativas: copiar resolver duplicaría protocolo de concurrencia/auditoría; compartir tabla de Workflow mezclaría ciclos y claves; ledgercliente sólo en sessionStorage no prueba resultado delservidor; reusar snapshotsTTL no resuelve el fallo. Se reutiliza journal/lease deUI en la siguiente integración, sin duplicar estados legacy demo ni publicar un motor nuevo.

Consecuencias: migración398, wrapperTemplate, auditoría explícita app+SQL, nonce sincontenido/mapeos/rawkey y sin borrado porTTL. Backup debe probar4formas nonce yRLS/privilegios. No objetivoFK para preservar claves gastadas tras erasure; consulta todavía exige acceso actual aobjetivo. Legacyhistórico purgado antes de estoshechos sigue sinreconstruirse. UIwrites yPDFrequieren waves ycriteriospropios; localPASS no habilitaOIDC/staging/productivo.
