# Primero aquí · OCS

Checkpoint de consolidación: **23 de noviembre de 2026**. Este documento explica qué recibes y cómo continuar sin confundir la demo con la plataforma terminada.

## Qué es y para quién

OCS, Optimus Claims System, aspira a ser la plataforma operativa de agencias de Public Adjusters: desde cliente, propiedad y póliza hasta claim, workflow, tareas, documentos, comunicaciones, aprobaciones y portales. Debe conservar trazabilidad y autoridad real sobre cada dato y efecto.

Cada agencia es un tenant con **entorno dedicado**. El control plane gestiona despliegues y operatoría global sin acceso implícito al contenido de clientes. La condición de superadmin no concede acceso general a claims; el soporte privilegiado debe ser temporal, acotado y auditable.

## ¿Es sólo un index.html?

**Sí nació como una demo estática centrada en `index.html`; no, hoy no consiste sólo en ese archivo.** La entrada sigue siendo HTML/Vite y contiene estructura demo heredada. El arranque es `src/bootstrap.js`; existen módulos frontend, API real, dominio, PostgreSQL, migraciones, workers y suites de pruebas. Sigue existiendo una demo sintética junto a flujos autenticados y conectados localmente.

La transición pendiente no es cambiar el nombre del HTML: es completar los recorridos full-stack, separar superficies demo/productivas, modularizar sin perder comportamiento, componer recursos confiables y demostrar operación real en staging y producción. No convertir todo a otro framework sin un plan de migración.

## Qué stack usa

- JavaScript ES modules y CSS, Vite 6, interfaz bilingüe ES/EN y carga diferida.
- Node.js/Fastify 5 para API; `pg` y PostgreSQL 17 con transacciones, RLS, capacidades y versionado optimista.
- `packages/ocs-domain` para reglas compartidas y pruebas puras.
- PDF con `pdf-lib`, pipeline documental privado/cuarentena/escaneo y workers de mínimo privilegio.
- Node test runner, fixtures PostgreSQL desechables y pruebas Native con Chromium/Chrome en recorridos identificados.
- CI en GitHub Actions, checks de publicación/CSP/bundle y packaging local. Un push de código no es una autorización para desplegar Pages o conectar proveedores.

No usa React, Next.js o una aplicación Airtable embebida como backend. El nombre `ocs-frontend-demo` de `package.json` es histórico.

## Qué está construido y qué funciona

Hay código y evidencia local para clientes/claims/propiedades/pólizas/carriers, permisos y sesiones, tareas/checklists/tablero/calendario, workflows, documentos y generación, aprobaciones, vistas compartidas, portales, reportes, configuraciones, finanzas de lectura, importación y control de recursos/worker/backup. La amplitud no equivale a aceptación integral de cada módulo.

T2370 añadió prueba duradera de creación original de propuestas y cierre futuro. T2371 conectó CSV/preview con creación revisada de draft Staff y recuperación. T2372 añadió revisión completa del lote persistido: decisiones de cliente, UUID/versión, propiedad/claim/titulares/Mortgage/customfields y estados terminales. Estos tramos tienen pruebas locales identificadas.

T2373 empezó acciones Staff de submit/cancel/approve/reject/reverse. Al comenzar este checkpoint sólo estaban aprobados 20 modelos nuevos; su recorrido HTTP/Native completo aún no estaba cerrado. El backend ya tiene esas operaciones; aprobar aplica atómicamente. No inventar otra acción `apply` separada.

Los resultados frescos y retenidos están en [VALIDACION.md](docs/checkpoints/2026-11-23/VALIDACION.md). [COBERTURA-40-DESTINOS.md](docs/checkpoints/2026-11-23/COBERTURA-40-DESTINOS.md) preserva los criterios, sin marcar módulos productivos por tener tests parciales.

## Qué no funciona como plataforma productiva

No hay despliegue operativo certificado, IdP corporativo/MFA ratificados, cloud/regiones/secretos/storage/restore/on-call productivos aceptados ni proveedores externos autorizados. La composición productiva vacía se rechaza deliberadamente. Los últimos gates locales no productivos son 0 PASS, 40 BLOCKED y 7 NOT_VERIFIED.

Email/SMS/voz, IA, firmas, billing, sincronizaciones y otros conectores tienen vistas, contratos o adaptadores según el caso, pero no son servicios vivos autorizados. Finanzas es mirror de procedencia explícita; una anotación no convierte una fuente sintética en contabilidad ni prueba una sincronización. Google Drive no está conectado.

Quedan criterios integrales, recorridos/browser por rol y tenant, verificación del harness Native en otros sistemas, modularización de archivos grandes y la operación real del entorno dedicado. Hay trabajo independiente local que puede continuar sin conectar cuentas.

## Dónde está el plan y cuál manda

1. Este checkpoint y [plan-siguientes-pasos.md](plan-siguientes-pasos.md) son la entrada de handoff consolidada.
2. [Plan inicial preservado](docs/origen/PLAN-INICIAL.md): copia del baseline `tasks/product-scope.md`, aprobado en sus tres propuestas Gate 1 el 25-10-2026. Mantiene siete grupos y 40 destinos. “Después” o “gated” no elimina una función.
3. [ADRs](docs/adr/) conservan decisiones técnicas; [reglas actuales](docs/architecture/REGLAS.md) explican cómo aplicarlas.
4. En el workspace original, las fuentes extensas siguen siendo `OCS_LIVE_PROGRAM.md`, `tasks/plan.md`, `tasks/todo.md`, la matriz de gates, el registro de decisiones y las matrices/inventarios de aceptación. Contienen historia acumulada y no deben copiarse indiscriminadamente al artefacto público.
5. [docs/waves](docs/waves/README.md) contiene referencias seleccionadas. La historia masiva y sus logs/backups siguen locales; no es necesario descargarla para instalar la aplicación.

Si hay contradicción, verifica actualidad, código y evidencia; conserva el requisito original y registra la diferencia. Un informe histórico no prevalece sobre una decisión humana aprobada ni una prueba actual reproducible.

## Diseño, referencias y skills

La dirección deseada es una interfaz corporativa para operación diaria con criterios Apple: jerarquía, tipografía legible, espaciado, feedback, estados de carga/vacío/error/permisos, teclado y movimiento reducido. Hay un sistema visual/CSS existente; no se afirma que todas sus pantallas ya alcancen el acabado final.

- **Airtable:** tipos de campos, filtros, vistas y flujo operativo; no celdas ni registros.
- **ClaimWizard:** módulos, navegación y patrones de documentos/tokens/workflows/reglas; sin expedientes o documentos de clientes, sin copiar código propietario.
- **Google Sheets:** referencia de fuentes financieras readonly y procedencia; no escritura ni conexión implícita.
- **Google Drive:** integración futura controlada para fuentes documentales si se aprueba; no una carpeta pública compartida como storage seguro.
- **Apple y skills de diseño:** dirección de UI y calidad del proceso, no otra base de datos ni autorización para sustituir la arquitectura.

Las ocho referencias solicitadas, qué aporta cada una y cuándo usarlas están en [DISENO-Y-SKILLS.md](docs/architecture/DISENO-Y-SKILLS.md). Deben leerse y fijarse a una revisión antes de instalar/ejecutar; no aplicar todas ciegamente ni reabrir decisiones ya aprobadas.

## Cómo se conecta todo

`index.html → bootstrap → shell/vistas → SDK autenticado → API Fastify → autorización/contexto → dominio/transacción PostgreSQL → auditoría/ledger/outbox → worker o storage privado`. Los proveedores externos sólo se componen con credenciales server-side y autorización explícita. El navegador nunca decide el tenant por un body arbitrario ni recibe secretos de proveedores.

Los UUID vinculan cliente/propiedad/póliza/claim, no nombres. Una subida entra en cuarentena y no es publicable por defecto. Un preview no aplica cambios. El solicitante no se autoaprueba; una respuesta incierta no se reenvía automáticamente. Owner/rol/sesión vigentes se comprueban antes y después del trabajo asíncrono.

## Cuatro decisiones humanas que no deben preguntarse otra vez

1. Entorno dedicado por agencia.
2. El cliente elige entre sus canales verificados disponibles para el login inicial del Portal.
3. Si Mortgage está oculto, `documents.write` solo no permite metadata/intake `policy_source`; exige Admin o visibilidad Mortgage.
4. Las tres propuestas base de Gate 1 fueron aprobadas.

D14–D19 conservan sus pendientes: autoridad global, IdP/MFA, reloj/frescura, cloud/regiones, continuidad y presupuesto/proveedores. El registro de operadores D14 no decide la fuente financiera. No inventar decisiones, conexiones, costos ni evidencia de producción para cerrar gates.

## Primer trabajo del siguiente desarrollador

Leer el roadmap, reproducir instalación y checks desde el checkout auditado, reconciliar el WIP T2373 y validar el lifecycle real por identidades separadas. Completar recuperación segura del caso misma versión tras reload sin RAM, customfield mapping/CSV masivo y aceptación integral del módulo 35. Continuar el resto de los cuarenta destinos y los gates externos en el orden del plan, sin perder las restricciones de privacidad y mínimo privilegio.
