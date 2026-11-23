# Rules, workflows, logs y automatizaciones

## Claim Activity Events

- Catálogo de eventos de claim, unos manuales y otros generados por sistema.
- Alimentan el activity log y sirven de entradas para condiciones y alertas.
- Tabla observada con 78 eventos, filtro, búsqueda, tamaño de página, paginación, Enabled, edición, impresión y exportación Excel.
- No se exportó la lista ni se abrió ningún evento.

## Claim Alerts and Conditions

- Motor reactivo: evento de inicio → opcionalmente evento de resolución → exclusiones por fase → antigüedad/demora → severidad/visibilidad.
- Pantalla ofrece crear condición/alerta, refrescar, ver claims por condición y editar regla.
- Patrones vistos: claim en pausa más allá de un plazo; falta de actualización durante un periodo con exclusiones de fase.
- No se abrió ninguna regla ni se ejecutó una búsqueda por condición.

## Action Item Workflows

- Los workflows mantienen listas predeterminadas de acciones asociadas a claims nuevos.
- La descripción del módulo indica que las acciones pueden crearse manualmente o generarse al crear un claim.
- Controles observados: Add Default Action Item, Refresh, Clone Workflow, Delete Workflow, Planning Sheet, Reassign, selector Workflow y starter recipes/tutorial.
- En el workflow visible la lista estaba vacía. No se cambió nada.

## Contact Segments

Zona de segmentación con creación y refresco. No se crearon segmentos, ni se seleccionaron contactos.

## Mensajes y email

- **Email Archiving:** whitelist/blacklist; entradas admitidas se enrutan, las bloqueadas se rechazan. Una marca de confianza permite saltar moderación; otros remitentes quedan para revisión.
- **Messages:** colas Waiting Review y Received, rango configurable de días y refresco.
- **Portal Messages:** textos por idioma y fase del claim para comunicar estado al policyholder.
- **Email Subjects:** formatos por tipo de destinatario, con preset/custom y contexto del claim.
- No se consultaron mensajes ni direcciones específicas; no se envió nada.

## Portal del cliente

- Acceso del policyholder con credenciales compuestas por código de compañía, PIN y número de archivo/claim.
- Configurable: marca/colores, áreas visibles (dirección de pérdida, claim, phase history, settlement/payment history, personal asignado y activity log público/todo), cargas de archivos y mensajes por fase.
- Los valores y contenidos propios de FRC se excluyen. No se visitó el portal de un cliente.

## Permisos y guardas

- Group Permissions muestra 119 permisos, agrupados por user group; ofrece View Members.
- La app advierte que un permiso de edición necesita lectura asociada y que los cambios se guardan automáticamente.
- No se eligió un grupo ni se tocó una casilla.

## Ciclo lógico propuesto para OCS (inferencia)

```mermaid
flowchart TD
  A[Evento de claim] --> B[Activity log]
  A --> C[Evaluar condición/alerta]
  C -->|evento + fase + demora| D[Crear alerta visible]
  C -->|condición cumplida al abrir claim| E[Action items]
  E --> F[Dashboard / bandeja de acciones]
  A --> G[Actualizar fase]
  G --> H[Mensaje de portal por idioma]
  H --> I[Cliente consulta portal]
  J[Plantilla de documento] --> K[Mapear campos del claim]
  K --> L[Validar/renderizar]
  L --> M[Guardar/descargar documento]
```

Las relaciones en este último diagrama marcadas como ciclo OCS son una síntesis conceptual para el diseño; ClaimWizard no se modificó ni se probaron automatizaciones.

## Prioridades tecnológicas para OCS

1. Motor de reglas declarativo con historial/versionado, simulación y explicación “por qué se activó”.
2. Timeline unificado de eventos humanos, sistema, comunicaciones y documentos con etiquetas de público/interno.
3. Workflows con plantillas de acciones, dependencias, calendario relativo, asignación, condiciones y fallback.
4. Mensajes por fase con idioma, canal, permisos, revisión/aprobación y simulación de vista cliente.
5. Control de permisos por recurso y campo con auditoría y vista previa, sin guardado implícito.
6. Plantillas con token catalog tipado y pruebas sintéticas, publicación versionada y download robusto.
