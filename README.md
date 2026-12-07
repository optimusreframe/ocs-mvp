# OCS · Optimus Claims System

Plataforma web para agencias de Public Adjusters: clientes, claims, documentos, tareas, aprobaciones, portales y operación por agencia. Proyecto en desarrollo; **no está listo para producción**. El repositorio conserva el nombre histórico `ocs-mvp`, pero el objetivo es una plataforma full-stack profesional.

**Empieza en [PRIMERO-AQUI.md](PRIMERO-AQUI.md).** Continúa con el [plan de siguientes pasos](plan-siguientes-pasos.md), el [checkpoint publicado del 23 de noviembre](docs/checkpoints/2026-11-23/ESTADO.md) y la [cobertura de los 40 destinos](docs/checkpoints/2026-11-23/COBERTURA-40-DESTINOS.md).

## Estado real

OCS nació como una demo basada en `index.html`. Actualmente tiene frontend modular, API Fastify, dominio compartido, PostgreSQL, aislamiento y permisos, almacenamiento documental privado, workers y pruebas. **`index.html` sigue siendo la entrada HTML de Vite; no es toda la plataforma.** La demo y los flujos Staff conectados conviven: una pantalla visible no significa que su integración externa o su aceptación productiva estén terminadas.

Desde el 1 de diciembre de 2026 hay una entrada Staff independiente con perfil de agencia, búsqueda de expedientes, creación y asignación de tareas, cambios de estado y reapertura, registro de metadatos documentales, envío de archivos a cuarentena, descarga interna y control del acceso de un titular al Portal. El centro de importación divide los CSV grandes en lotes revisables sobre la API. El resumen de propuestas de ClaimWizard enlaza con el historial del lote. Desde una fila activa, Staff puede abrir el expediente autorizado y volver a la misma fila. Para compilarla usa `npm run build:staff`. El perfil mixto conserva la demo y los portales. El checkpoint publicado el 23 de noviembre tiene su propia [validación histórica](docs/checkpoints/2026-11-23/VALIDACION.md). La [evaluación del stack](docs/architecture/ARQUITECTURA.md) explica cómo reproducir el recorrido actual con dos sesiones y PostgreSQL local.

Desde Inicio se consultan el resumen de la agencia, las prioridades y la actividad reciente. El ajustador puede completar una tarea de expediente, cliente o agencia y volver a sus prioridades filtradas. [Guía de Inicio](PRIMERO-AQUI.md#empezar-el-día-en-staff)

Una tarea directa de cliente se puede crear, editar y reabrir desde Cliente360. La bandeja de tareas presenta la misma tarea en lista y tablero. El primer recorrido local verificó que una confirmación de alta perdida se recupera por lectura y que el operador puede volver al tablero con el filtro que estaba usando. [Trabajo diario en Staff](PRIMERO-AQUI.md#gestionar-una-tarea-de-cliente-desde-la-ficha-y-la-bandeja)

Desde la ficha del cliente, el personal con acceso a hipotecas puede consultar registros activos y archivados de sus propiedades aunque el cliente aún carezca de expediente. Con permiso de escritura puede corregir el estado del préstamo, el escrow y la fecha de verificación, y recuperar la confirmación tras una interrupción. [Hipotecas en Cliente360](PRIMERO-AQUI.md#consultar-o-corregir-una-hipoteca)

En Pólizas de Cliente360 se puede consultar la aseguradora registrada y vincular o sustituir explícitamente una aseguradora del catálogo de la agencia. El operador revisa el identificador y la versión antes de confirmar. [Vínculo de aseguradora](PRIMERO-AQUI.md#vincular-una-aseguradora-a-una-póliza)

Desde la cartera, el personal autorizado puede crear un expediente para un cliente existente, vincular su propiedad y titulares y revisar la póliza opcional. El expediente se abre en la etapa inicial del workflow publicado por la agencia. [Alta manual en Staff](PRIMERO-AQUI.md#crear-un-expediente-desde-la-cartera-staff)

En un expediente existente, Staff permite corregir los datos de pérdida, reasignar al responsable y vincular o sustituir la póliza por otra activa del mismo cliente y propiedad. Cada cambio comprueba la versión del expediente y conserva una confirmación recuperable. [Datos de pérdida](PRIMERO-AQUI.md#corregir-los-datos-de-pérdida-de-un-expediente) · [Reasignación](PRIMERO-AQUI.md#reasignar-el-responsable-de-un-expediente) · [Póliza del expediente](PRIMERO-AQUI.md#vincular-o-sustituir-la-póliza-de-un-expediente)

En el detalle de un expediente abierto, el personal autorizado puede consultar el workflow fijado, revisar los documentos requeridos y confirmar un cambio de etapa. [Guía del workflow](PRIMERO-AQUI.md#cambiar-la-etapa-de-un-expediente-abierto)

En Reportes puedes consultar los totales de expedientes autorizados y descargar un CSV privado de los filtros aplicados. En Documentos puedes revisar una plantilla AcroForm y generar un PDF interno para el expediente. [Guía de Reportes](PRIMERO-AQUI.md#consultar-un-reporte-de-expedientes-y-descargar-su-csv) · [Guía de PDF por expediente](PRIMERO-AQUI.md#generar-un-pdf-privado-desde-el-expediente)

En «Equipo y licencias», un administrador puede revisar la suspensión de una membresía y consultar el resultado si se interrumpe la confirmación. [Guía de suspensión](PRIMERO-AQUI.md#suspender-una-membresía-de-la-agencia) · [Permisos de operación por rol](PRIMERO-AQUI.md#cambiar-los-permisos-de-operación-de-un-rol)

El alta manual también prepara una bienvenida. El autor la revisa en Staff y un segundo operador la aprueba para que el titular la lea en Portal. [Revisar un borrador](PRIMERO-AQUI.md#revisar-la-bienvenida-de-un-expediente) · [Configurar los textos ES/EN](PRIMERO-AQUI.md#configurar-el-texto-de-bienvenida-de-nuevas-altas)

En «Logo y marca del Portal», el administrador configura la marca que verá el cliente al entrar al portal de su agencia. [Nombre y color](PRIMERO-AQUI.md#cambiar-el-nombre-y-el-color-del-portal) · [Publicar o retirar el logo](PRIMERO-AQUI.md#publicar-o-retirar-el-logo-de-la-agencia) · [Visibilidad de hipotecas por rol](PRIMERO-AQUI.md#cambiar-la-visibilidad-de-hipotecas-para-un-rol)

Desde Administración de campos, un administrador prepara una migración de valores y otro revisa su aplicación. Si un registro cambia durante la revisión, el lote conserva todos los valores anteriores. [Guía de revisión de campos](PRIMERO-AQUI.md#revisar-una-migración-de-valores-de-un-campo)

En el Directorio de clientes, cada operador puede recuperar sus filtros y columnas, compartir una configuración y volver desde Cliente360 a la misma fila. Al aplicar una vista compartida se comprueban los permisos del destinatario. [Guía del Directorio](PRIMERO-AQUI.md#configurar-el-directorio-de-clientes)

La biblioteca de Plantillas permite revisar un borrador versionado, comprobar el mapeo de campos con valores sintéticos y descargar el PDF de demostración de esa revisión. [Guía de Plantillas](PRIMERO-AQUI.md#revisar-una-plantilla-documental-de-la-agencia)

La Cartera de Staff permite guardar filtros, orden y columnas por operador. El usuario puede volver a la vista después de abrir un expediente y conserva acceso a los campos que autoriza su membresía. También puede compartir la configuración con otro operador, que la aplica con sus propios permisos. [Guardar una vista](PRIMERO-AQUI.md#guardar-una-vista-personal-de-cartera) · [Compartir una vista](PRIMERO-AQUI.md#compartir-una-vista-de-cartera-con-otro-operador)

En Workflow Studio, el gestor puede revisar las etapas de la agencia y publicar una versión para futuras altas. El historial permite identificar por ID qué workflow se restaura cuando varios comparten número de versión. [Publicación desde Staff](PRIMERO-AQUI.md#revisar-un-borrador-de-workflow) · [Historial y restauración de workflows](PRIMERO-AQUI.md#restaurar-una-configuración-anterior-del-workflow)

Desde el perfil de agencia, el directorio reúne los clientes autorizados con sus propiedades, pólizas y expedientes. Desde la ficha del cliente se pueden corregir, archivar y reactivar propiedades, pólizas y titulares. Archivar a un titular revoca sus sesiones de Portal en la agencia. [Mantenimiento de activos](PRIMERO-AQUI.md#mantener-propiedades-y-pólizas-de-un-cliente) · [Guía del directorio](PRIMERO-AQUI.md#consultar-un-cliente-sus-propiedades-y-sus-pólizas)

El directorio permite registrar un cliente, corregir su perfil y asociar las propiedades, titulares y pólizas que se utilizan al preparar un expediente. [Guía de alta de cliente](PRIMERO-AQUI.md#preparar-un-cliente-para-abrir-un-expediente)

La cartera incluye un filtro de cerrados. El cierre y la reapertura pasan por el workflow del expediente y conservan sus vínculos. La reapertura exige permiso y motivo. [Guía del archivo](PRIMERO-AQUI.md#cerrar-y-reabrir-un-expediente)

Staff guarda la referencia de la primera carga en la sesión de la pestaña. Si se interrumpe la respuesta, el operador puede consultar la versión recibida o cancelar un intento aún pendiente. El piloto también prueba el recorrido del titular con una sesión independiente. Tras el escaneo sintético, el archivo compartible sigue siendo interno hasta que Staff confirma la publicación. El titular recibe los bytes al conceder acceso y obtiene 404 al retirarlo. El antivirus, la entrega de OTP y la infraestructura reales requieren validación en staging.

En Staff, una propuesta pendiente de ClaimWizard puede convertirse en un borrador. El operador revisa las filas elegibles y decide para cada una si corresponde crear un cliente o vincular uno existente. La operación muestra el número del expediente, el nombre propuesto y el destino elegido antes de confirmar. Si se interrumpe la respuesta, la misma pestaña permite consultar el acuse original al volver a entrar. La guía de inicio incluye el recorrido. [PRIMERO-AQUI.md](PRIMERO-AQUI.md)

Staff también permite a un administrador solicitar la siguiente extracción de ClaimWizard cuando la anterior está cerrada. Con dos extracciones verificadas, el personal autorizado puede comparar las filas ausentes por propuesta y ordinal. La prueba de navegador usó exportaciones sintéticas de una agencia. [Recorrido en Staff](PRIMERO-AQUI.md#revisar-dos-exportaciones-en-staff)

Una propuesta convertida conserva un historial de selección. Staff puede localizar las propuestas con filas fuera del lote y consultar qué filas se omitieron, con la clasificación que tenían al convertir. Las conversiones anteriores al esquema 482 muestran sólo los recuentos disponibles.

Desde una fila omitida, Staff puede registrar el lote de una revisión posterior que incorporó el mismo registro de origen. El acuse conserva quién tomó la decisión, la fecha y los ordinales originales de ambas propuestas. Se puede consultar después de una reversión.

Staff también permite registrar una fila inválida o en conflicto mientras la propuesta sigue sin lote. La bandeja «Con excepciones registradas» recupera esas decisiones por agencia y conserva su historial cuando cambia el origen.

Staff distingue las excepciones pendientes de las correcciones verificadas. Para acreditar una corrección, el operador elige un lote aplicado de una revisión posterior. OCS comprueba que existe una única fila con la misma identidad de origen. La admisión original y su clasificación permanecen en el historial. Desde el acuse, el operador puede consultar si ese mismo lote sigue aplicado o fue revertido y comparar su versión actual con la que se verificó.

## Stack y estructura

| Ruta | Responsabilidad |
|---|---|
| `staff.html` → `src/staff-entry.js` | Entrada independiente del personal de agencia y módulos conectados a la API |
| `index.html` → `src/bootstrap.js` | Entrada, arranque y carga diferida del frontend |
| `src/` | JavaScript ES modules, vistas/SDK/controladores, CSS, ES/EN y contratos de interfaz; mantiene módulos demo heredados |
| `packages/ocs-domain/` | Reglas puras de dominio y sus pruebas |
| `server/app.js` y módulos de `server/` | API Fastify 5, autorización, transacciones, servicios, proveedores y workers |
| `server/db/migrations/` | Migraciones tenant en orden de aplicación. El esquema local llega a la 486 |
| `server/control-plane/` | Registro/operación de entornos dedicados; diez migraciones separadas |
| `server/test/` | Contratos HTTP/PostgreSQL y fixtures sintéticos; parte del navegador requiere Chrome local |
| `scripts/` | Build Vite 6, CSP, límites de bundle, packaging, checks de seguridad/publicación |
| `tasks/` seleccionado | Herramientas ejecutables de aceptación y documentos requeridos por pruebas; la evidencia masiva queda local |
| `docs/` | Arquitectura, reglas, decisiones, checkpoint y referencias de waves |
| `Airtable/`, `CLaim Wizard/` | Mapas estructurales de referencia, sin registros de clientes ni conectores activos |

Runtime de CI: Node.js 22; PostgreSQL 17; dependencias fijadas con `package-lock.json`. No hay React/Next.js en el stack actual. `pdf-lib`, `pg`, Helmet/rate limiting y validación de esquemas forman parte de la implementación. No introducir otro framework por apariencia sin una migración y una decisión explícitas.

## Arranque local

```sh
npm ci
npm run dev
```

Esto abre la demo sintética local; no arranca una plataforma productiva. Para API y DB locales, sigue [ARQUITECTURA.md](docs/architecture/ARQUITECTURA.md). El proyecto no carga automáticamente `.env.example` como configuración del servidor: configura las variables en tu terminal o en tu gestor local.

```sh
npm run db:up
npm run db:migrate
npm run db:seed
npm run dev:api
```

Usa únicamente una DB loopback desechable y datos sintéticos. Los comandos QA tienen guardas y bases `ocs_qa*`; no apuntarlos a DBs de clientes. La composición productiva permanece cerrada hasta tener recursos, identidad, secretos y aprobación verificables.

## Validación

```sh
npm run test:domain
npm run test:ui-contracts
npm run test:publication-guard
npm run check:ci-workflow
npm run build
npm run verify:staff
npm run test:api
npm run db:backup:rehearsal
npm run verify:local-release
```

`test:api` requiere Docker/imagen PostgreSQL local; usa bases desechables. Con PostgreSQL 17 ya instalado, `OCS_TEST_PG_BIN=/ruta/a/postgresql/bin npm run verify:staff` prueba el paquete Staff con un clúster temporal local. Los fixtures Native usan `playwright-core` declarado y un Chrome local; configura `OCS_CHROME_EXECUTABLE` si no está en una ruta estándar. No se descarga automáticamente un navegador ni se acredita todavía CI universal. Consulta el checkpoint: no se afirma que toda la suite `verify:local` o un despliegue staging se hayan ejecutado por pasar un subconjunto.

Para reproducir el caso histórico de actualización del Portal de socios dentro de la suite API, restaura el directorio `dist/` del paquete v1 aprobado en `.local-release/ocs-0ab25be73ca1a737ae4d/dist/` y verifica sus archivos contra el SHA-256 de su manifiesto. Ejecuta también `npm run build` para preparar la interfaz actual. La prueba abre ambas versiones en Chromium con el mismo almacenamiento de sesión. Los paquetes históricos permanecen en el archivo local de desarrollo.

El recorrido de cuarentena con ClamAV usa el ejecutable local `clamscan` y una base oficial de firmas vigente. Para incluirlo en el ensayo con PostgreSQL nativo, exporta `CLAMAV_DATABASE_PATH` con la ruta absoluta del directorio que contiene las firmas oficiales `main.cvd`, `daily.cvd` y `bytecode.cvd`. Define `CLAMAV_MAX_DATABASE_AGE_HOURS` con el máximo de antigüedad aceptado, de 1 a 48 horas. El verificador comprueba las firmas con `sigtool`. Si los ejecutables están fuera de `PATH`, indica sus rutas en `CLAMSCAN_BIN` y `SIGTOOL_BIN`. Sin la variable de firmas, el resumen TAP cuenta ese caso como omitido.

## Cómo continuar

1. Lee `PRIMERO-AQUI.md`, el roadmap y las reglas antes de cambiar código.
2. Reconciliación por wave: estado real → brecha → contrato → implementación → pruebas apropiadas → evidencia y siguiente paso.
3. Respeta las cuatro decisiones ya aprobadas y la separación solicitante/revisor.
4. Usa las referencias y el proceso de diseño de [DISENO-Y-SKILLS.md](docs/architecture/DISENO-Y-SKILLS.md).
5. Conserva contratos, permisos y datos al reducir gradualmente los archivos grandes; no reescribas todo ni reduzcas el alcance a la demo.

No subir `node_modules`, secretos, `.env` reales, bases, backups, documentos/celdas de clientes, logs ni archivos de release generados. Las dependencias se reproducen con `npm ci`; la selección aprobada está en [CHECKPOINT-INCLUSIONES-EXCLUSIONES.md](CHECKPOINT-INCLUSIONES-EXCLUSIONES.md). Los docs revisados pueden vivir en Git, pero **ningún Markdown de desarrollo entra en `public/`, `dist/` ni en los artefactos productivos**.
