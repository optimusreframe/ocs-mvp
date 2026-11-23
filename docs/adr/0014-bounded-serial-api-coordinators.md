# ADR0014 · Coordinadores de pruebas seriales con estado SQL continuo

2026-11-19, decisión técnica local del harness. No decisión humana productiva ni cambio de topología.

T2284registró dos selecciones completas376con cancelaciones por deadlines30/45min. Cero assertionFAILno demuestra ejecución de los archivos pendientes. El segundo recorrido más lento no tuvo causa probada; recursos propios disponibles no certifican rendimiento. Más timeout global sin otra hipótesis sería repetición.

Se divide el inventario completo en bloques seriales de hasta64archivos, bajo una sola preparación/cierre de DBprincipal y template prístino. Nodeya ejecuta cada archivo en su proceso de test; el nuevo límite de coordinador no introduce una transacción o memoria JScompartida que antes existiera entre archivos. SQL, roles, filesystemfixture y orden global permanecen continuos. Copias dedicadasADR0013siguen por escenario y no por bloque.

Presupuesto finito por coordinador30min; upperbound ceil(N/64)*(timeout+grace), declarado. No promesa de velocidad ni garantía de terminar ante un caso atascado. No cambia ningún presupuesto de worker. Cada archivo exactamente una vez; resumen global sólo con sumas de conjuntos disjuntos y reporter validado. Timeout/cancelación corta y marca incompleto; assertionfailse conserva y permite seguir como el Nodecoordinador anterior. Prohibido reportarPASSsi faltan resúmenes o bloques.

Alternativas rechazadas: elevar indefinidamente deadline único; ejecutar sólo remanentes; shards con DBnueva por grupo; paralelizar archivos que comparten fixtures; rebajar asserts o cargar datos de cliente. Validación SQLreal cruzará procesos/coordinadores, sin acreditar seguridad/RLSdel producto. Es cambio explícito de orquestación de evidencia local, no readiness productiva.

## Validación final T2285

Contrato inicial22PASS, guard adicional23PASS. Primer PGfalló1porque NODE_TEST_CONTEXT heredado hacía recursivo el coordinador anidado: el parser rechazó el resumen ausente y no fingióPASS. Se elimina esa marca interna sólo en el fixture anidado; PG1PASS luego PG1PASSreforzado con3PIDdistintos/argumentos reales/SQLcontinuo y probe eliminado. No cambia DBguard ni roles.

Completa378/6bloques:3618tests/3614PASS2FAIL2SKIP0CANCELLED,exit1. Los6terminan,resúmenes equilibrados/args/orden exactos,un mismo entornoDB. El guard de escritores22falla al añadirse23válido; baseline nominal22+escaneo total lo corrige tras la corrida,26contratos finalesPASS. No nueva completa posterior;los otros2709inputs globales exactos, sin cambios runtime/worker/UI/SQL. Segundo fallo realChrome:role de activeElement null vsstatus tras recuperación confirmada en definiciones,causa abierta. No atribuible al worker ni resuelto por esta wave.

Orquestación aceptada localmente con fallos propagados,sin aceptación funcional global ni producción.8copias+template9limpiadas/0remanentes,183paquetes/280evidenciasprevias exactos. Mantener modelosADR0013/0014y todos los archivos en próximas comprobaciones.
