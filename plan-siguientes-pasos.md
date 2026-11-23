# Plan de siguientes pasos · checkpoint 2026-11-23

Objetivo intacto: convertir OCS en plataforma web full-stack de producción para Public Adjusters, con entorno dedicado por agencia. **Este checkpoint no cierra el producto, el módulo 35 ni una fase productiva.** Conserva los siete grupos y cuarenta destinos del [plan inicial](docs/origen/PLAN-INICIAL.md).

## Orden de ejecución

| Prioridad | Trabajo pendiente | Entrega y prueba de salida |
|---|---|---|
| Hecho | Consolidar repositorio y handoff, reconciliar las 2 revisiones remotas y 16 locales divergentes, revisar exclusiones con el usuario | Checkpoint `08733a7` aprobado y publicado en main; árbol remoto verificado, sin force push ni despliegue de Pages. Código, pruebas, docs y mapas seleccionados preservados |
| P0 | Reconciliar WIP T2373 con último cierre T2372 | SDK/controller/view del lifecycle identificados; aprobar flujos reales requester→reviewer, reject/cancel/reverse y guardas, o mantenerlos explícitamente como WIP |
| P0 | Recuperación del lifecycle con misma versión tras reload sin cuerpo RAM | No auto-retry/forget; demostrar con solicitudes retenidas que no quedan efectos tardíos admisibles antes de retirar un pendiente; versión avanzada no atribuye un nonce original |
| P1 | Completar Import Center 35 | Mapping dinámico de customfields; CSV masivo/chunks con revisión por lote, dedupe/conflictos, fuentes/versiones, aprobación independiente, lineage y rollback elegible; criterios integrales uno por uno |
| P1 | Portabilizar y consolidar harness de navegador | Se sustituyeron 47 rutas personales por helper y dependencia declarada; verificar CI/Linux/Windows y todos los fixtures; soporte reproducible de CI; separar contratos/injected HTTP/Native/staging; no sumar reruns como casos nuevos |
| P1 | Aceptación vertical del core | Clientes→propiedades→pólizas→claim→workflow→tareas→documentos→Portal con roles y agencias distintas, concurrencia, revocación, recovery y auditoría |
| P1 | Modularizar archivos grandes sin reescritura ciega | Reducir `src/full-demo.js`, `server/app.js` y suite API central por límites de dominio; contratos y comportamiento actual preservados; ADR antes de cambiar framework |
| P1 | Completar UI corporativa y accesibilidad por superficie | Diseño existente + dirección Apple; layouts, ES/EN, teclado, foco, permisos, móvil 320/768/1024/1440, loading/empty/error, reducido movimiento; evidencia real |
| P2 | Cerrar los 40 destinos según matriz | No eliminar “Después” ni “gated”; pruebas y aceptación por dominio según tabla inferior |
| P2 | Decisiones productivas D14–D19 y procedencia financiera | Owner/IdP/MFA/reloj/cloud/RPO/RTO/retención/presupuesto/proveedores ratificados; fuente financiera independiente; tutoriales de decisiones sin pedir otra vez las cuatro aprobadas |
| P2 | Componer staging dedicado por agencia con autorización | Recursos reales, secretos server-side, TLS/ingress/DB/storage/scanner/leases/workers, bindings verificables y prueba de aislamiento; no recursos sintéticos para pasar gates |
| P2 | Integraciones externas por proveedor | Contrato→sandbox→OAuth/scopes mínimos→retención/consentimiento→límites/costos→observación→aprobación; no conectar automáticamente cuentas existentes |
| P3 | Continuidad y operación productivas | Restore real cifrado por agencia, RPO/RTO medidos, legal hold, monitoreo/alertas, runbooks, rollback, incidentes y responsables |
| P3 | Auditoría final y release | Todos los criterios/gates con evidencia apropiada; evaluación de seguridad y pruebas E2E staging; aprobación explícita del release y despliegue |

## Backlog completo por los siete grupos

La [matriz de 40 destinos](docs/checkpoints/2026-11-23/COBERTURA-40-DESTINOS.md) es parte de este plan. Los siguientes pendientes no reducen sus criterios:

1. **Inicio (1–3):** dashboard, prioridades y actividad derivados exclusivamente de datos autorizados; totales/períodos/enlaces reproducibles, no indicadores de demo presentados como reales.
2. **Claims y clientes (4–9):** cartera, detalle, archivo, Customer 360, vistas/campos y assets vinculados; criterios de creación/edición/cierre/reapertura, permisos de campo/Mortgage, paginación, conflictos y revocación completos por rol.
3. **Operaciones (10–14):** tareas/checklists/Kanban y transiciones; publicación de workflow versionada sin romper claims; automatizaciones en dry-run con límite/owner/aprobación; calendario y recordatorios con zona horaria y sin envíos externos no aprobados.
4. **Comunicaciones (15–19):** Gmail/read intake y adjuntos/matching explicable; cuarentena de no asociados; historial SMS/voz y consentimiento; aprobaciones con identidades separadas y soporte/handoff scoped. Adaptadores y UI no acreditan conexión viva.
5. **Expedientes y portales (20–24):** cuarentena/escaneo/publicación/descarga privada; templates/versiones/PDF; identidad/evidencia legal e-sign; Portal con canales verificados y revocación; Mitigation con share/expiración y autoridad real de issuer. Mantener pruebas de sesiones separadas.
6. **Finanzas e inteligencia (25–31):** procedencia y fechas/frescura del mirror; Leads/Transactions/Gastos/Entradas readonly; decisiones de conversión y fuente; reportes con denominadores correctos; IA con datos autorizados, evaluación, topes y revisión humana. No tratar el registro de operadores como fuente financiera.
7. **Configuración y administración (32–40):** usuarios/roles/capacidades, branding aislado, credenciales/consentimientos, Import Center completo, alcance offline/cache/conflictos, backup/retención, soporte superadmin temporal, control plane sin acceso por defecto a claims y billing/créditos con presupuesto/medición aprobados.

## Decisiones y dependencias

D14: autoridad del registro global; D15: IdP/MFA/step-up; D16: reloj y frescura de atestaciones; D17: proveedor/región/backup manteniendo agencia dedicada; D18: RPO/RTO/retención/legal hold/on-call; D19: proveedores y presupuesto/topes. El [registro preservado](OCS_PRODUCTION_DECISION_REGISTER.md) es histórico; sus precios de ejemplo no son cotizaciones actuales. Revalidar con fuentes oficiales al tomar una decisión económica.

Las decisiones ya aprobadas se preservan: topología dedicada, elección de canales verificados del Portal, regla Mortgage/D13 y tres propuestas Gate 1. Los tutoriales locales T2361 (fuentes financieras), T1885/D15 y D16 siguen como referencia en el workspace; consolidar su recomendación cuando se trate esa dependencia, sin conectar servicios para investigarla.

## Rutina obligatoria de desarrollo

Antes de cada wave: revisar worktree/plan/artefactos/tests, reutilizar evidencia vigente por bytes, elegir una brecha real y buscar antes de añadir. Escribir contrato con criterio verificable; implementar y validar según alcance. Registrar cambios/comandos/resultados/fallos/límites/next step una sola vez. No repetir una prueba sin hipótesis nueva. No resolver incertidumbre reintentando silenciosamente.

Antes de cerrar un módulo/fase: auditar sus criterios uno por uno y adjuntar evidencia suficiente. Contratos, HTTP de actor inyectado, navegador con cookies locales, staging y producción son categorías distintas. Una suite verde no sustituye aislamiento y operación reales.

## Siguiente acción concreta

Completar la validación del WIP de importación y su recuperación de misma versión, antes de declararlo aceptado. El resto del backlog local puede avanzar sin que D14–D19 autoricen conexiones externas. El checkpoint permite retomar con el código y criterios preservados; no asegura que una nueva cuenta/servicio/cloud esté aprobado.
