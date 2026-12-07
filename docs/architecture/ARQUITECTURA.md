# Arquitectura y conexión entre componentes

## Decisión técnica del 1 de diciembre de 2026

**Conservar PostgreSQL 17, Node.js y Fastify 5. Separar las entradas de interfaz con Vite y trasladar cada recorrido operativo a Staff.** El trabajo crítico está en la autorización de operaciones reales, la continuidad de los datos y la operación por agencia. El lote de importación, por ejemplo, exige una transacción que crea o vincula clientes y expedientes, registra el origen y avanza la versión del lote. Su reversión comprueba dependencias posteriores. El motor relacional y el servidor actuales ya ejecutan ese contrato.

| Alternativa | Beneficio para OCS | Coste y criterio de decisión |
|---|---|---|
| ES modules + Vite, un backend modular | Reutiliza sesión, SDK, SQL y workers. Permite distribuir sólo Staff y cargar las vistas al abrirlas. | Elegida para el siguiente recorrido. Extraer rutas y estado por dominio con pruebas que atraviesen el límite. |
| React y TypeScript sobre Vite | Componentes compartidos y tipos en formularios ricos o vistas con muchas transiciones. | Piloto opcional en una vista aislada si el equipo observa regresiones repetidas o cambios que requieren tocar demasiadas vistas. Comparar tiempo de implementación, errores de permisos/estado, bytes descargados, foco y complejidad de mantenimiento con la misma tarea. |
| Next.js o nuevo backend | SSR podría justificarse si aparece contenido público con requisitos de búsqueda o renderizado inicial medido. | La necesidad actual es un workspace privado con sesión y datos por agencia. Una segunda capa de servidor también tendría que preservar cookies, caché privada, control de versión y autorización de cada acción. |
| Dividir en microservicios o cambiar de base | Despliegue o escalado independiente donde se demuestre una presión concreta. | Ya hay workers independientes. Medir colas, latencias y contención en staging antes de fragmentar la transacción de importación o cambiar de motor. |

El lockfile fija Vite 6.4.4 y Fastify 5.12.7. Vite clasifica 6.4 como rama de parches de seguridad. Conviene ensayar una actualización de Vite por separado con ambas compilaciones, CSP, carga diferida y retorno OIDC. PostgreSQL publica soporte de la rama 17 hasta noviembre de 2029. Para el servidor, fijar en staging el parche del Node LTS elegido por CI y ejecutar también la suite local con ese binario. [Soporte de Vite](https://vite.dev/releases) · [Soporte de PostgreSQL](https://www.postgresql.org/support/versioning/) · [Versiones Node](https://nodejs.org/en/about/previous-releases) · [Fastify LTS](https://fastify.dev/docs/latest/Reference/LTS/)

### Conversión revisada de importaciones

La propuesta guardada identifica su generación y versión. En Staff, cada decisión incluye el ordinal revisado y, para un cliente existente, su UUID y versión. El servidor comprueba la propuesta completa y el mapeo vigente dentro de la transacción. La creación del borrador y el acuse se confirman juntos. Un vínculo histórico conserva su lote pero carece de nonce original verificable.

La consulta y la cancelación del intento usan la misma clave y membresía que el envío. Cancelar antes de la admisión conserva un registro que impide ejecutar más tarde ese intento. Consultar después del commit devuelve el lote original, incluso si éste ya cambió de estado. La aprobación y la reversión siguen el ciclo de revisión del lote.

El esquema 482 añade la selección histórica a la misma transacción. Cada fila conserva su ordinal dentro de la propuesta, la clasificación observada y la decisión de inclusión en el lote. Una conversión antigua sólo ofrece los totales que ya existían. La API vincula propuesta, lote y agencia antes de entregar el detalle y vuelve a comprobar la visibilidad Mortgage cuando corresponde. El listado filtra en PostgreSQL antes de aplicar su límite de página. El cursor identifica también el filtro y el ámbito del operador.

El 3 de diciembre, una instalación limpia desde el lockfile reprodujo los 790 archivos del paquete Staff que se probó en Chrome y PostgreSQL 17.12. La selección parcial, la recuperación del acuse y la conciliación persistente ya funcionan con el stack elegido. Quedan por medir la contención con carga representativa y la operación de los proveedores en staging.

La migración 483 guarda la decisión sobre una omisión. PostgreSQL verifica la identidad de origen dentro de la agencia y la encuentra una sola vez en cada propuesta. También comprueba el registro aplicado, su versión de origen y la fila incluida en la revisión posterior. La operación bloquea el lote de destino mientras registra el vínculo y la auditoría en la misma transacción. Repetir la misma decisión devuelve el acuse original. El acuse conserva el hecho histórico si el lote se revierte después.

La migración 484 conserva el acuse de una revisión explícita por agencia, propuesta y número de fila. Al registrar, el servidor vuelve a clasificar la propuesta completa y comprueba su generación, el checkpoint y el mapeo. La excepción y su auditoría se guardan juntas. El filtro de la bandeja comprueba que exista una excepción visible antes de paginar los resultados. La respuesta de listado sólo contiene metadatos de la propuesta. El detalle conserva la clasificación original y el momento de la revisión.

El esquema 485 enlaza una excepción registrada con una conversión posterior. La propuesta original puede seguir sin lote. El servidor coteja la identidad en ambas propuestas, el ordinal incluido y la trazabilidad de la fila aplicada. Durante la decisión bloquea la versión del lote y guarda el acuse y la auditoría en la misma transacción. Las bandejas agrupan propuestas por la existencia de filas pendientes o verificadas. El acceso a una corrección requiere visibilidad tanto del origen como del destino. La prueba de permisos incluye un dato hipotecario incompleto en una fila excluida del lote posterior.

El GET de seguimiento termina en `/exception/correction/target-status`. Recibe la propuesta y el ordinal de origen. El servidor deriva el lote del vínculo persistido y comprueba acceso a ambas partes. Devuelve los ordinales, las referencias y las versiones histórica y actual. Un lote aplicado conserva la versión verificada y una reversión la incrementa en uno. El endpoint funciona sobre acuses creados con la primera aplicación del esquema 485.

### Entrada Staff y distribución

El cliente Staff entra por `staff.html` → `src/staff-entry.js` → sesión del mismo origen → selección de membresía → perfil devuelto por la API. La cartera consulta `/v1/claims` y abre el resumen por ID de claim y cliente. Desde el historial de importación, Staff comprueba la fila activa, lee el resumen por UUID y obtiene de la respuesta el cliente que necesitan los paneles de tareas y documentos. Al volver consulta la página de origen de nuevo. El personal autorizado puede crear y asignar tareas, cambiar su estado o reabrirlas, registrar metadatos del documento, confirmar el envío de bytes a cuarentena y descargar un archivo interno limpio y confirmar o retirar el acceso de un titular vinculado al Portal. Cada operación vuelve a consultar su ámbito y sus precondiciones. Import Center reutiliza las vistas y controladores de los lotes. Cada solicitud del nuevo workspace identifica la membresía que se seleccionó en pantalla. Fastify contrasta esa precondición con el actor que resolvió de la sesión antes de ejecutar la operación. El perfil carga sólo su lector de capacidades. El SDK operativo y las vistas se descargan al entrar en el recorrido correspondiente.

- `npm run dev` y la ruta `/staff.html` sirven para desarrollar la entrada. Para obtener datos se requiere una sesión válida en la API del mismo origen.
- `npm run build:staff` genera `dist-staff/`. Tanto `/` como `/staff.html` sirven Staff al montar esa carpeta en la raíz del origen. El build controla el grafo importado y comparte la política CSP.
- `npm run package:staff-release` reúne esos archivos bajo `dist/` en un paquete local junto al servidor, los workers, el lockfile y las migraciones. El manifiesto registra los bloqueos de despliegue.
- `npm run build` conserva el build mixto. La demo y las entradas de Portal y Mitigation conservan sus rutas en ese perfil. El despliegue Staff por sí solo necesita orígenes o artefactos propios para los portales cuando se habiliten.
- `npm run verify:staff` comprueba el paquete local, instala sus dependencias productivas en modo offline y ejecuta Chrome contra su frontend con API simulada y con PostgreSQL desechable.
- Para reproducir el flujo con Chrome, Docker y la imagen local de PostgreSQL 17, ejecutar `npm run build:staff` y después `OCS_NATIVE_STAFF_ARTIFACT=staff OCS_TEST_FILE=staff-import-lifecycle-production-browser-postgres.test.js npm run test:api`. Crea una base desechable, dos sesiones sintéticas y un servidor HTTPS local. El acceso de un usuario a través de un IdP externo sigue siendo un criterio de staging.

El caso `staff-manual-claim-production-browser-postgres.test.js` cubre el alta, el cambio de etapa y el archivo de expedientes. Para ejecutarlo sobre la entrada Staff de la compilación mixta, prepara `npm run build` y ejecuta `OCS_TEST_FILE=staff-manual-claim-production-browser-postgres.test.js npm run test:api`. Para el paquete dedicado, `npm run verify:staff` incluye ese recorrido y el de importaciones.

En una máquina con PostgreSQL 17 instalado, `OCS_TEST_PG_BIN=/ruta/absoluta/bin npm run verify:staff` ejecuta el mismo caso de navegador y el mismo paquete en un clúster temporal. El verificador elige un puerto de loopback, aplica el rol de pruebas, comprueba que el directorio pertenece a esa ejecución y detiene el clúster al terminar. Este modo también admite la suite de API completa mediante `node server/test/run-api-tests-native-disposable.mjs` con la misma variable. El modo predeterminado usa Docker y su imagen local de PostgreSQL 17.

### Reproducir una prueba de Staff contra el paquete exacto

`verify:staff` ejecuta una selección de recorridos. Para verificar específicamente Visibilidad y Marca con PostgreSQL 17 nativo, usa los dos paquetes de la misma fuente. Desde la raíz, con Node 22, Chromium y `OCS_TEST_PG_BIN` configurados, ejecuta en la misma terminal:

```sh
(
  set -e
  npm run build:staff
  npm run build

  bundle_id() {
    node --input-type=module - "$1" <<'JS'
import { createProductionBundle } from './scripts/package-production-bundle.mjs';
const bundle = await createProductionBundle({ frontend: process.argv[2] });
console.log(bundle.manifest.bundleId);
JS
  }
  OCS_NATIVE_STAFF_BUNDLE_ID=$(bundle_id staff)
  OCS_NATIVE_PORTAL_BUNDLE_ID=$(bundle_id mixed)
  export OCS_NATIVE_STAFF_BUNDLE_ID OCS_NATIVE_PORTAL_BUNDLE_ID
  export OCS_NATIVE_STAFF_ARTIFACT=staff
  export OCS_TEST_FILES='["staff-access-policy-scope-visibility-production-browser-postgres.test.js","staff-agency-logo-dedicated-browser-postgres.test.js"]'
  unset OCS_TEST_FILE OCS_TEST_NAME_PATTERN
  node server/test/run-api-tests-native-disposable.mjs
)
```

El coordinador indica dónde guardó el resultado. Comprueba `complete`, `exitCode` y los totales de `api-test-file-batches.json`. En cada prueba, el registro del navegador identifica el paquete y los hashes de los recursos recibidos. Esto permite distinguir un cambio de comportamiento de un ensayo que abrió una compilación anterior.

### Cómo se conecta una cita entre Portal y Staff

El titular crea una solicitud de cita desde Portal. En Staff, la bandeja abre esa solicitud por expediente e identificador. Al agendarla, la API guarda el evento y la relación con la solicitud dentro de la misma transacción. El acuse identifica el evento exacto, incluso si varias citas tienen el mismo título. Staff usa ese identificador para abrir la agenda. Si se pierde la respuesta, consulta el resultado del intento original. [Bandeja de Staff](../../src/staff-entry-portal-inbox.js) · [Relación entre solicitud, evento y expediente](../../server/db/migrations/161_portal_appointment_claim_integrity.sql).

Al reprogramar o cancelar, el calendario actualiza el evento y el mensaje público de la solicitud. La API de Portal filtra las citas por el titular que las pidió. El mensaje de la agencia expresa la hora en su zona y la lista del titular muestra cada extremo de la cita con el desfase del navegador. [Vista pública del expediente](../../src/portal-public-claim-view.js) · [Formato del horario](../../src/portal-appointment-list.js).

## Flujo de una interacción

```mermaid
flowchart LR
  H[staff.html] --> B[src/staff-entry.js]
  B --> V[Sesión Staff y cartera]
  V --> S[SDK autenticado ES modules]
  L[index.html] --> M[src/bootstrap.js y shell histórico]
  M --> S
  S --> A[Fastify API]
  A --> P[Actor, membresía, permisos y versión]
  P --> D[Dominio y transacción]
  D --> DB[(PostgreSQL de agencia)]
  D --> Q[Auditoría, ledger y outbox]
  Q --> W[Workers de mínimo privilegio]
  W --> O[Storage privado / adaptadores aprobados]
  C[Control plane separado] --> R[Identidad de recursos y leases]
  R --> A
```

La demo tiene estado local/sintético y no representa esa cadena completa. Identificar los consumidores Staff reales por sus SDK/controladores y pruebas; no abrir conexiones de demo para simular producción.

## Entornos y aislamiento

Entorno dedicado por agencia; control plane distinto para registro de entornos, autoridad de operatoría y recursos. No guardar claims de varias agencias en un registro global de soporte. PostgreSQL aplica tenant/actor/capacidades/RLS y locks transaccionales; la aplicación no confía en IDs de agencia/actor arbitrarios recibidos en bodies.

Al 4 de diciembre hay 486 migraciones en `server/db/migrations` y 10 en `server/control-plane/migrations`. Son historia revisada del esquema, **no archivos viejos prescindibles**. No borrar o renumerar para “limpiar” GitHub. Existen ADRs de allocation gaps y roles. `packages/ocs-domain/src/persistence-inventory.js`, `retention-policy.js` y las pruebas documentan clases de datos/retención.

## Dominios

Agency/membership/principal/capabilities → cliente/policyholder → property/policy/carrier → claim/workflow → task/checklist/event → document/version/quarantine/publication → approval → portal/share. Importación guarda staging y lineage separados de negocio. Finanzas distingue fuente/versión/frescura y anotación operativa; IA y billing no alteran esas fuentes por su cuenta.

Las relaciones se resuelven por UUID, no por nombre. `If-Match`/versiones previenen sobrescrituras. Los nonce/idempotency ledgers evitan efectos repetidos según cada contrato; un replay puede devolver estado actual y no una foto histórica. Owner/auth/tenant/rol se revalidan también tras await; resultados tardíos no deben restaurar datos retirados.

## Documentos y proveedores

Archivo→cuarentena→escaneo→clasificación/permisos→publicación explícita→descarga autorizada. Storage privado y workers separados; no publicar carpetas de clientes ni URLs firmadas en Git. `pdf-lib` genera vistas/documentos, no firmas legales por sí mismo.

Los adaptadores externos dependen de scopes, consentimiento, custodia de secretos y límites aprobados. Google Drive es una integración futura; no hay conexión activa acreditada. Google Sheets financiero es readonly y su fuente debe ratificarse. Nunca exponer API keys/OAuth refresh tokens al frontend.

## Desarrollo local

`npm ci` y `npm run dev` ejecutan la demo Vite. Para API local: PostgreSQL loopback con `npm run db:up`, migración/seed sintéticos y el launcher QA (`npm run dev:api`). `npm run dev:demo-api` + `npm run dev:demo` son otro recorrido demo/API local según sus variables QA; comprobar el proxy de `vite.config.js` y `OCS_LOCAL_API_TARGET` antes de usarlos. No cambiar el destino de una DB existente para hacer pasar una prueba.

`npm run test:api` crea infraestructura PostgreSQL desechable; no usa bases de clientes. El helper Native usa `playwright-core` declarado y un navegador local seleccionado por `OCS_CHROME_EXECUTABLE` o rutas estándar; falta verificar todos los recorridos en Linux/Windows. `verify:local` es más amplio y costoso que domain/UI/build: registrar qué comandos se ejecutaron realmente.

La composición productiva vive en `server/production-*` y workers relacionados. El rechazo con recursos vacíos es una protección correcta, **no un servidor productivo funcionando**. Packaging local tampoco despliega.

## Deuda estructural visible

`src/full-demo.js`, `server/app.js` y la suite `server/test/api.test.js` son grandes. Modularizar por contratos y dominios conservando comportamiento; mejorar separación demo/Staff y portabilidad del harness. El checkpoint no justifica sustituirlos ciegamente por Next.js/React ni reducir los 40 destinos a las pantallas ya terminadas.
