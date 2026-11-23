# OCS · Optimus Claims System

Plataforma web para agencias de Public Adjusters: clientes, claims, documentos, tareas, aprobaciones, portales y operación por agencia. Proyecto en desarrollo; **no está listo para producción**. El repositorio conserva el nombre histórico `ocs-mvp`, pero el objetivo es una plataforma full-stack profesional.

**Empieza en [PRIMERO-AQUI.md](PRIMERO-AQUI.md).** Continúa con el [plan de siguientes pasos](plan-siguientes-pasos.md), el [checkpoint actual](docs/checkpoints/2026-11-23/ESTADO.md) y la [cobertura de los 40 destinos](docs/checkpoints/2026-11-23/COBERTURA-40-DESTINOS.md).

## Estado real

OCS nació como una demo basada en `index.html`. Actualmente tiene frontend modular, API Fastify, dominio compartido, PostgreSQL, aislamiento y permisos, almacenamiento documental privado, workers y pruebas. **`index.html` sigue siendo la entrada HTML de Vite; no es toda la plataforma.** La demo y los flujos Staff conectados conviven: una pantalla visible no significa que su integración externa o su aceptación productiva estén terminadas.

El último checkpoint cerrado de desarrollo es T2372. Hay trabajo posterior T2373 de acciones de importación en curso y documentado; no se presenta como funcionalidad aceptada. Los resultados y límites actuales se publican en [VALIDACION.md](docs/checkpoints/2026-11-23/VALIDACION.md).

## Stack y estructura

| Ruta | Responsabilidad |
|---|---|
| `index.html` → `src/bootstrap.js` | Entrada, arranque y carga diferida del frontend |
| `src/` | JavaScript ES modules, vistas/SDK/controladores, CSS, ES/EN y contratos de interfaz; mantiene módulos demo heredados |
| `packages/ocs-domain/` | Reglas puras de dominio y sus pruebas |
| `server/app.js` y módulos de `server/` | API Fastify 5, autorización, transacciones, servicios, proveedores y workers |
| `server/db/migrations/` | 478 migraciones tenant revisadas; no borrar ni renumerar |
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
npm run test:api
npm run db:backup:rehearsal
npm run verify:local-release
```

`test:api` requiere Docker/imagen PostgreSQL local; usa bases desechables. Los fixtures Native usan `playwright-core` declarado y un Chrome local; configura `OCS_CHROME_EXECUTABLE` si no está en una ruta estándar. No se descarga automáticamente un navegador ni se acredita todavía CI universal. Consulta el checkpoint: no se afirma que toda la suite `verify:local` o un despliegue staging se hayan ejecutado por pasar un subconjunto.

## Cómo continuar

1. Lee `PRIMERO-AQUI.md`, el roadmap y las reglas antes de cambiar código.
2. Reconciliación por wave: estado real → brecha → contrato → implementación → pruebas apropiadas → evidencia y siguiente paso.
3. Respeta las cuatro decisiones ya aprobadas y la separación solicitante/revisor.
4. Usa las referencias y el proceso de diseño de [DISENO-Y-SKILLS.md](docs/architecture/DISENO-Y-SKILLS.md).
5. Conserva contratos, permisos y datos al reducir gradualmente los archivos grandes; no reescribas todo ni reduzcas el alcance a la demo.

No subir `node_modules`, secretos, `.env` reales, bases, backups, documentos/celdas de clientes, logs ni archivos de release generados. Las dependencias se reproducen con `npm ci`; la selección aprobada está en [CHECKPOINT-INCLUSIONES-EXCLUSIONES.md](CHECKPOINT-INCLUSIONES-EXCLUSIONES.md). Los docs revisados pueden vivir en Git, pero **ningún Markdown de desarrollo entra en `public/`, `dist/` ni en los artefactos productivos**.
