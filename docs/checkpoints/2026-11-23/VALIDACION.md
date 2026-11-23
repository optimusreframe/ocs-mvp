# Validación del checkpoint · 2026-11-23

Resumen estructurado: [VALIDACION.json](VALIDACION.json). Los logs, capturas, manifiestos y hechos sintéticos quedan en `tasks/checkpoints/2026-11-23/` del workspace original, fuera de Git. También se validó un árbol candidato con dependencias reinstaladas mediante `npm ci --offline --ignore-scripts`, sin copiar `node_modules`.

| Frontera / comando | Resultado actual | Límite |
|---|---|---|
| Dominio `test:domain` | 269 PASS en candidato limpio | Reglas puras; no despliegue |
| Interfaz `test:ui-contracts` | 7.093 PASS en candidato limpio | Incluye 20 modelos WIP; no aceptación E2E del writer T2373 |
| API/PG seleccionados `test:api` | 682 tests: 680 PASS, 2 SKIP, 0 FAIL | Seis archivos indicados en JSON; no toda la colección API. Los SKIP no cuentan como PASS |
| Native del lector guardado | 1 PASS; Cookie opaca, TLS, PG17 y Chrome local; cuatro anchuras | Sólo GET; no prueba de mutaciones lifecycle ni IdP externo |
| Harness portable | 47 módulos parseados, 3 tests del helper PASS y Native PASS | Linux/Windows y todos los fixtures no ejecutados |
| Frontera productiva `test:production-boundary` | 533 PASS en candidato | Contratos de cierre seguro; no producción funcionando |
| Otros grupos del pipeline | 18 grupos PASS; desglose en JSON | Scanner, storage, workers, proveedores simulados, backup, inventarios, etc.; no sumar duplicados |
| Publicación de docs | 3 PASS | README permitido por allowlist; Markdown en static rechazado |
| Build Vite/CSP/chunks | PASS | Artefacto estático; no despliegue |
| Packaging verificado | 67 PASS y 14 tipos de worker offline; 916 archivos y 177 de dist | Composición productiva vacía rechazada correctamente |
| Smoke de control plane PG | PASS, loopback desechable | No registro de operadores productivo |
| Restore cifrado actual | SQL478, 232 tablas, 903 filas sintéticas y 15 entradas privadas: PASS | Dos clusters locales y HTTP loopback posterior; no restore productivo ni UI tras restore |
| Inventario AC14 | 351 rutas dinámicas: 297 referencias manuales, 54 candidatas y ninguna sin mapear | Referencias de código, no prueba de aislamiento |
| Crosswalk AC01–19 | 19 referencias coherentes; el validador ejecuta 0 tests | Metadata: 13 local_covered y 6 partial; no cierre de fase |

El runtime local `02ef16e757a33db79b27` y sus 177 archivos de dist son idénticos a los usados en el Native portable actual. La documentación revisada no entra en public, dist ni el bundle.

## Fallos encontrados y corregidos

Los checks estáticos antiguos no seguían el helper financiero actual, el fixture de restore exclusivamente loopback ni el historial sellado de logo. Se conservaron sus restricciones reales: ninguna red arbitraria nueva, ninguna escritura del mirror y ningún grant directo de la app al ledger.

El candidato limpio reveló un YAML OpenAPI necesario que no se había incluido: ahora se incluye. Un test de configuración asumía una ruta personal; ahora la calcula desde su módulo. Un test de Inbox observaba el reintento antes de completar su revisión asíncrona; ahora espera una condición observable y acotada, manteniendo los mismos argumentos, nonce y efecto único.

El inventario de rutas no entendía concatenaciones ni buscaba los fixtures registrados. Se mantiene su alcance como búsqueda de candidatos; 17 referencias manuales apuntan a los positivos OpenAPI actuales, sin convertirlas en pruebas de aislamiento o staging.

Los primeros fallos permanecen en logs privados y no se cuentan como aprobados. Cada repetición validó esas hipótesis o cambios; no se suman los reruns.

## Qué no se afirma

No se ejecutó toda la colección `test:api` ni la cadena completa `verify:local`. Se identifican archivos y comandos ejecutados, incluidos los 19 grupos del pipeline estático. El Node observado fue 26.7.0; CI está configurado con 22 y su ejecución remota no está acreditada por este checkpoint.

No hay evidencia de staging desplegado, IdP corporativo, cloud/cuentas/proveedores conectados, performance productiva, pagos o validez legal e-sign.

T2373 tiene código y modelos pero queda WIP: necesita pruebas dedicadas de interfaz, HTTP y Native por identidades separadas, y resolver el caso de misma versión tras reload sin RAM. Los 40 criterios y los gates productivos permanecen abiertos. Este checkpoint es un punto verificable para continuar, no un release productivo.
