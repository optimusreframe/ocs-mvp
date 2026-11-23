# Airtable — esquema visible y flujo operativo

## Fuente y alcance

Fuente: vista compartida pública **FRC Grid View**. Se registran solo encabezados, tipos y controles de la vista. No se incluyen valores de celdas ni se abrieron registros.

La página compartida no expone el editor de la base. Este inventario cubre la cuadrícula visible, no automatizaciones, interfaces, permisos o configuración de workspace.

## Tabla y tipos de campo observados

| Campo | Tipo mostrado |
|---|---|
| Name | Texto de una línea |
| Type of Loss | Selección única |
| Notas Emily | Texto largo |
| Address | Texto de una línea |
| Insurance | Selección única |
| Claim # | Texto de una línea |
| Notes | Texto largo |
| Mitigation Company | Selección única |
| Status | Selección única |
| Settlement | Selección única |
| Update | Selección única |
| Encargado next step | Selección única |
| Inspection | Selección única |
| Coverage | Selección única |
| Estimate | Selección única |
| 10k Limit | Selección única |
| Estimate Amount | Moneda |
| Settled Amount | Moneda |
| Undisputed Payment | Moneda |
| Date Received UP | Fecha |
| Ins. Adjuster | Texto de una línea |
| Ins. Adjuster Phone | Teléfono |
| Ins. Adjuster Email | Email |
| Litigation | Selección única |
| Sketch Requested | Selección única |
| Xact Sketch Name | Texto largo |
| Xact Photos Name | Texto largo |
| Sketch Done | Selección única |
| Sketch + Fotos | Selección única |

Los nombres son etiquetas del esquema, no valores de ningún registro.

## Organización y controles de la vista

- Cuadrícula compartida con dos campos principales fijos a la izquierda y otros campos que continúan horizontalmente.
- Agrupación por `Status` y `Settlement`.
- Controles visibles: búsqueda, ocultar/mostrar campos, filtro, agrupación, orden, altura de filas y más opciones de vista.
- Los grupos incluyen controles de resumen; el pie de la tabla permite elegir agregaciones por columna.
- No se identificó criterio de orden activo en la barra.
- No se modificaron filtros, agrupación, orden, campos, filas ni configuración.

## Flujo que sugiere el esquema (inferencia)

1. El caso se identifica y clasifica por tipo de pérdida y aseguradora.
2. `Status` y `Settlement` organizan el pipeline en grupos.
3. `Update` y `Encargado next step` parecen representar el seguimiento y el próximo responsable/acción.
4. `Inspection`, `Coverage`, `Estimate` y `10k Limit` sugieren hitos de evaluación/cobertura.
5. Los campos de importe y fecha describen información financiera del settlement; no se copiaron sus valores.
6. `Litigation`, los campos de sketch y las referencias Xact apuntan a una rama de trabajo técnico/legal.
7. Notas separadas permiten registrar observaciones; su contenido no forma parte de este mapa.

Esta secuencia es inferida por las etiquetas de campos y agrupación. No confirma reglas automáticas, asignación de responsables ni notificaciones.

## Pendiente para consulta en vivo

Otras tablas y bases vinculadas; relaciones, lookup y rollup; fórmulas y validaciones; opciones completas de selección; criterios de cada vista; formularios e interfaces; automatizaciones y scripts; extensiones, permisos, historial, integraciones y logs; y la semántica formal de los estados. Se ampliará durante el desarrollo de OCS si los metadatos pueden observarse sin exponer celdas reales.
