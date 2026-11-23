# ClaimWizard — mapa funcional de consulta (FRC)

**Alcance:** inventario de navegación y superficies funcionales observadas en la sesión autenticada de ClaimWizard, preparado como referencia para diseñar una alternativa más moderna en OCS. La inspección fue de solo lectura. No se crearon, editaron, actualizaron, eliminaron, asignaron, enviaron ni configuraron registros; tampoco se abrieron expedientes individuales ni documentos de clientes. No se copiaron nombres, direcciones, identificadores, importes ni contenido privado de FRC.

**Certeza:** “Observado” significa que la sección y sus controles generales se vieron en la interfaz. “Menú visible” significa que se vio el nombre del módulo, sin entrar a su configuración. Este mapa describe la interfaz encontrada y no pretende ser una especificación completa de campos de cada formulario.

## 1. Estructura general

La aplicación presenta una barra superior global, una barra lateral de módulos y un área de trabajo con pestañas internas.

### Barra superior

- Acceso **Fast Entry**.
- Búsqueda global.
- Menú de usuario/cuenta.
- Barra de alertas con contadores por tipo: alertas críticas e importantes, próximos vencimientos, acciones vencidas, acciones próximas y mensajes por revisar.

### Pestañas del área de trabajo

| Pestaña | Función visible |
|---|---|
| Dashboard | Resumen operativo con indicadores, agenda, vencimientos, fase de claims, actividad reciente y elementos vigilados. Incluye acceso para personalizar el layout y opción para ocultar información sensible. |
| Open Claims | Workbench tabular de claims con vistas, filtros, condiciones, paginación y columnas configurables. |
| Action Items | Bandeja de acciones con vista por usuario, rango de días y opciones de vencimiento/asignación. |
| The Board | Tablero visual por fase u otra vista; tiene controles de tamaño, orden, filtro, impresión y tema. |
| Messages | Cola de mensajes recibidos/revisión con ventana temporal y refresco. |

### Accesos laterales

1. Home
2. Clients
3. Claims
4. Companies
5. Staff
6. Schedule
7. Reports
8. The Library
9. Admin

La interfaz incluye además búsqueda lateral y una herramienta de acceso múltiple. No se probaron estas dos herramientas con datos.

## 2. Módulos observados

### Dashboard

Panel de gestión de cartera con métricas financieras resumidas, conteos de claims/clientes, próximos vencimientos (por ejemplo, Tolling, Recoverable Depreciation, Proof of Loss y CRN), agenda, resumen por fase y actividad vigilada. Incluye periodos/paginación para algunos widgets, personalización del tablero y ocultación de información sensible. Los valores de negocio no se reproducen en este documento.

### Open Claims / Workbench

- Vistas **All Claims** y **My Claims**.
- Filtros de asignatario, rol y estado/territorio.
- Búsqueda dentro de condiciones del workbench y control para ocultar claims sin actualización reciente.
- Refresco, opciones, selector del número de filas por página y paginación.
- Columnas observadas: opciones, file #, cliente, “on behalf of”, fecha de pérdida, fase, severidad, motivo, dirección/estado, peril, relación, asignatarios/roles, carrier, número de claim de la aseguradora, plazos (Tolling, depreciación recuperable, CRN), fecha de contrato, antigüedad, última actualización y alertas.
- Indicadores visuales de alertas con leyenda de severidad.

No se abrió ninguna fila, menú de fila, selector de actualización ni formulario del claim.

### Claims

Vista de entrada con búsqueda de claims, acceso a **Claim Reports**, acceso a **My Claim Reports** y una zona de **Recently Viewed Claims**. La zona estaba vacía en la sesión observada. No se ejecutaron búsquedas ni se abrió un expediente.

### Clients

Pantalla de clientes con campo de búsqueda y botón Search, accesos **All Clients** y **My Clients**, y acción visible **New Client and Claim**. No se ejecutó la búsqueda ni se inició el alta.

### Companies

Pantalla de búsqueda de compañías, selector para elegir el conjunto de compañías que listar, botón **View** y acción visible **Add A New Company**. No se abrió el listado ni el formulario de creación.

### Staff

Pantalla de búsqueda de personal, estado inicial sin persona seleccionada, checkbox **Include Inactive Staff** y navegación alfabética A–Z / All. No se abrió un perfil ni se cambiaron criterios.

### Schedule

- Calendario con navegación entre meses, botón Today y vistas **month / week / day / list**.
- Visibilidad **All / Me / Staff**.
- Búsqueda de eventos, categoría, refresco e impresión.
- Acción **Add Item** visible; no se abrió.
- Panel de resumen del día/agenda junto al calendario.

### Action Items

- Selector **View** (la sesión mostró “My Action Items”).
- Checkbox **Explicitly Assigned**.
- Rango **Days**.
- Opciones para incluir acciones sin fecha y vencidas; refresco automático.
- **Options** y **Refresh**.
- En la sesión, la bandeja informaba que no había acciones próximas.

### The Board

La vista observada se organiza por fases y claims. Su barra contiene selectores de vista y alcance, refresco, tamaño de tarjeta, orden (Oldest/Newest y controles de dirección), campo Filter, Print y Theme. El tablero mostró estado de carga durante el recorrido; no se abrieron tarjetas ni se cambió el orden o tema.

### Messages

Cola de revisión con contadores **Waiting Review** y **Received**, selector de antigüedad configurable (3, 7, 14, 21, 30, 60 o 90 días) y **Refresh**. La cola indicó que no había mensajes para revisar. No se abrió ni envió ningún mensaje.

### Reports

Catálogo que indica **195 reports available**, selector **Select a Report**, acceso **Report Catalog** y **Refresh**. No se seleccionó ni ejecutó ningún reporte, por lo que no se atribuyen nombres o campos de reportes que no fueron verificados.

### The Library — recursos y documentos de referencia

La biblioteca es una colección de materiales/tutoriales enlazados, agrupados por proveedor o tema. Se observaron estas categorías y tipos:

- **ClaimWizard Academy:** Getting Started Guide and Tutorials; Configuration Guide for Administrators; Document Template Guide; Claim Phase and Action Item Worksheet; Email and SMS Archiving Guide; Managing Claim Alerts and Conditions.
- **Merlin Law Group:** guías por estado para Arizona, California, Colorado, Florida, Georgia, Illinois, Louisiana, New Jersey, New York, North Carolina, Pennsylvania, South Carolina y Texas.
- **Professional Associations:** directorio/enlaces a asociaciones profesionales de public adjusters, nacionales y estatales/regionales.
- **TheClaim.club:** recurso de comunidad/formación para profesionales.
- **Additional Resources:** enlace a United Policyholders.

Se registraron títulos y categorías visibles, no se abrieron enlaces ni se descargaron archivos.

### Admin — menú de configuración visible

El panel de administración expone estos módulos:

1. Account Summary
2. Company Setup
3. Group Permissions
4. Email Archiving
5. Default File Folders
6. Portal Configuration
7. Contact Segments
8. Action Item Workflows
9. Claim Activity Events
10. Claim Alerts and Conditions
11. Templates

Solo se leyó el menú. No se entró en páginas de cuenta, permisos, plantillas o ajustes ni se tocaron controles.

## 3. Flujos funcionales que se desprenden de la interfaz

Los siguientes son flujos identificables por los accesos y controles observados; no se completaron transacciones ni formularios:

1. **Seguimiento operativo:** Dashboard → Open Claims → filtrar por vista/asignatario/rol/territorio → revisar fase, fechas y alertas.
2. **Gestión de cartera:** Clients → búsqueda o All/My Clients → New Client and Claim.
3. **Catálogo de compañías:** Companies → buscar o elegir el conjunto → View → Add A New Company.
4. **Trabajo asignado:** Action Items → definir vista, días, asignación y vencimientos → revisar/refrescar.
5. **Planificación:** Schedule → elegir rango/vista y personal → buscar eventos o abrir Add Item.
6. **Trabajo visual por fase:** The Board → elegir vista/alcance → filtrar, ordenar y ajustar tarjetas.
7. **Revisión de comunicaciones:** Messages → seleccionar ventana temporal → revisar colas pendientes/recibidas.
8. **Consulta analítica:** Reports → seleccionar un reporte del catálogo.
9. **Ayuda y cumplimiento operativo:** The Library → elegir guías, hojas de trabajo, referencias legales por estado o asociaciones.
10. **Configuración de la firma:** Admin → seleccionar una de las áreas del menú de configuración.

## 4. Observaciones para traducir el modelo a OCS

- La navegación combina superficies de trabajo rápidas (Dashboard/Claims/Actions/Board/Messages) con módulos maestros laterales (Clients/Companies/Staff/Schedule/Reports/Library/Admin).
- Claims es el objeto central: concentra fase, peril, dirección de pérdida, compañía aseguradora, asignatario, roles, plazos, severidad/alertas y actividad.
- Hay dos patrones de entrada a claims: un workbench de cartera y una pantalla dedicada con búsqueda e informes.
- La operación prioriza vistas por asignación, filtros y tableros visuales, además de alertas transversales.
- Biblioteca y Admin son áreas distintas: la primera publica guías/documentación; la segunda agrupa configuración de la organización y sus flujos.
- La interfaz ofrece reportes numerosos como catálogo, pero su contenido debe verificarse por separado en un entorno de demostración antes de replicar cada reporte.

## 5. Límites de este levantamiento

- Se recorrieron las pantallas generales enumeradas, pero no formularios de alta/edición ni perfiles individuales.
- No se inspeccionaron los campos internos de un claim, cliente, compañía o miembro del staff, ya que eso requeriría abrir registros de FRC con información privada.
- No se abrió contenido de documentos ni enlaces externos de la biblioteca; solo se inventariaron nombres/categorías que estaban visibles.
- No se probó el catálogo de reportes, opciones de configuración, impresión, actualización, asignación, envío, carga/descarga ni cambios de estado.
- El tablero tardó en cargar y no se observó su contenido.
- En Claims, solo se observó la entrada de búsqueda, reportes y recientes; no se buscaron registros.
- El recorrido original terminó en Messages. En la revisión posterior, la pestaña quedó en The Library. No se modificó ninguna preferencia ni dato.

## 6. Método y protección de datos

Se usó la sesión del navegador ya abierta por el usuario y se limitó la navegación a módulos y pestañas de lectura. En listados, la documentación conserva únicamente estructura y nombres de controles; omite los datos de filas que aparecieron en pantalla. No se usaron APIs, exportaciones, descargas, llamadas de red desde la página, ni conexiones a otras cuentas.

## 7. Segunda pasada: configuración, documentos y reglas

Esta ampliación cubre más paneles de Admin y el motor de plantillas. Solo se consultaron pantallas y listas; no se cambiaron valores ni se ejecutaron acciones.

### Company Setup

La pantalla **Company Profile** expone campos de identidad/contacto de la agencia y su logo: nombre, identificador fiscal, dirección, ciudad/estado/ZIP/país, teléfonos, fax, email, website y logo. Dispone de **Refresh** y **Save**; el logo se reemplaza mediante clic/arrastrar y soltar, con recomendación de PNG transparente. Los valores de FRC no se transcriben.

### Default File Folders

- Selector **File Section**. Opciones observadas: Claims, Claims – Residential Only, Claims – Commercial Only, Claims – Business Interruption Only, Clients y Staff.
- Cada sección mantiene un árbol de carpetas predeterminadas; se observaron categorías generales de claims como General, Insurance Letters, Mitigation, Mold Tests y PA.
- Acciones visibles: Reload, Save, añadir carpeta, borrar, mover arriba/abajo, editar y reorganizar por teclado/arrastrar. Los atajos mostrados incluyen `+` (subcarpeta), `Alt+` (misma jerarquía), Delete, F2 y Ctrl+flechas.
- No se seleccionaron otras áreas ni se tocaron carpetas.

### Portal Configuration

Subtabs observados:

- **General:** activar/desactivar el portal. La guía indica acceso por código de agencia, PIN del cliente y número de archivo o claim de aseguradora; incluye URL/badge de acceso. Los valores propios de FRC se omiten.
- **Appearance:** display/company name y opciones visuales para color principal, sidebar, menú, esquinas, ícono de navegación y fondo de navegación activa; hay una vista previa. El color principal puede afectar plantillas de documento.
- **Features:** visibilidad configurable de Loss Address, Claim Information, Claim Phase History, Settlement History, Payment History, Assigned Claim Personnel y variantes del Claim Activity Log (All Entries / Public Only). El panel también tiene la opción de permitir cargas de archivos por policyholders.
- **Portal Messages:** selector de idioma y tabla fase→texto visible al cliente. Se observaron alrededor de tres docenas de fases; el mensaje y su etiqueta se pueden personalizar por fase. No se copiaron los textos de FRC.
- El panel incluye **Save Settings**; no se activó ni guardó ningún control.

### Group Permissions

La interfaz informa que existen **119 permisos** que controlan lo que un usuario puede ver y hacer. Se elige un grupo y luego permisos; hay botón **View Members**. La pantalla advierte que un permiso de edición requiere su permiso de lectura correspondiente y que estos cambios se guardan automáticamente. No se eligió grupo ni se marcaron permisos.

### Email Archiving / Messaging Senders

- Área de remitentes con tabs **Whitelist** y **Blacklist**.
- Columnas observadas: email y **Require Moderation**.
- Regla descrita en la interfaz: blacklist rechaza mensajes; whitelist los acepta/rutea; los remitentes de confianza pueden saltar moderación, y los no confiables quedan para revisión. La moderación desactivada puede dejar pasar spam hacia el archivo del claim.
- No se copiaron direcciones ni se cambiaron remitentes, moderación o reglas.

### Contact Segments

Área separada de segmentación de contactos con **New Segment** y **Refresh**, más un enlace a instrucciones. No se creó ni abrió un segmento.

### Claim Action Items / workflows

- Admin gestiona listas predeterminadas de acciones para claims nuevos. La descripción indica que pueden agregarse manualmente o generarse cuando se crea el claim.
- Selector **Workflow** (por ejemplo, plantilla de workflow para claim nuevo), contador de acciones y estado vacío.
- Controles visibles: Add Default Action Item, Refresh, Clone Workflow, Delete Workflow, Planning Sheet, Reassign y acceso a starter recipes/tutorial.
- En la configuración observada, la lista del workflow elegido tenía cero acciones. No se añadió, clonó, borró ni reasignó nada.

### Claim Activity Events / logs

- Eventos de actividad configurables se muestran en el activity log del claim. Parte los añade el usuario y parte el sistema.
- La aplicación usa eventos para decidir cuándo existen condiciones/alertas.
- Tabla con 78 entradas observadas, estado Enabled, Add New Claim Activity Event, filtro, búsqueda, selector de 10 filas, paginación, Print y Excel; cada fila ofrece Edit.
- Solo se observó el esquema y el recuento; no se exportó la tabla ni se abrió una fila.

### Claim Alerts and Conditions / rules

- Las alertas/condiciones responden en tiempo real a cambios de claim y pueden mostrarse después de cierto tiempo.
- Cada regla observada combina evento de entrada, evento de resolución, exclusiones por fase, demora y severidad. Hay **Add New Condition/Alert**, Refresh, View Claims by Claim Condition y Edit.
- Ejemplos de lógica, sin datos de claims: claim en pausa durante un periodo; falta de actualización reciente, excluyendo ciertas fases.
- No se abrió el editor de regla ni se ejecutó View Claims.

## 8. Template engine y generación documental

### Panel Document Templates

La ruta visible es **Admin → Templates → Document Templates**. La lista tiene búsqueda, Download All y plantillas seleccionables. En la sesión se vieron tres plantillas propias de FRC (un acuerdo y dos variantes de Letter of Representation); los nombres/archivos específicos no se replican aquí.

Al seleccionar una plantilla, el panel presenta:

- Título y fecha de actualización.
- **Active?** y **Generate as PDF?**.
- Archivo DOCX asociado.
- **Validate Template**.
- Selector **Recent Claims** y alternativa **Select Test Record**, con **Test Template**.
- **Show/Hide Fields**, que abre el catálogo de campos; filtro para buscar tokens y campo **Test a Template Field**.
- Acciones **Close**, **Save**, **Download**, **Delete** y **Let The Wizards Do It!**.

El flujo visible sugiere una plantilla DOCX con campos del modelo de datos; puede activarse, configurarse para producir PDF, validar y probar con un registro seleccionado. El motor distingue contexto y expone tokens con nombres/descripciones. No se probó el renderizado porque el selector usa claims reales; no se pulsaron Test, Validate, Save, Delete ni “Let The Wizards Do It!”.

### Catálogo de campos

La vista de campos expone aproximadamente **457 tokens** agrupados por entidad (conteo de nombres del catálogo visible; puede incluir alias y variantes de capitalización). Grupos visibles:

| Familia | Conteo aproximado |
|---|---:|
| Agent | 21 |
| Appraiser | 21 |
| Association | 21 |
| Claim / claim | 13 |
| Client | 29 |
| Company | 16 |
| Court | 20 |
| Independent adjuster (Indadj) | 21 |
| Insurance | 46 |
| Loss | 22 |
| Mortgage | 18 |
| Personnel | 120 |
| Property / property | 3 |
| Property management (Propmgmt) | 21 |
| Settlement / Settlements | 48 |
| User | 16 |

Los campos cubren datos de contacto y direcciones, firmas, datos de compañía/aseguradora, póliza, pérdida, claim, personal asignado, propiedad, fechas, pagos y settlements. No se copiaron valores de ningún cliente ni tokens sensibles de hipoteca/cuenta. El catálogo incluye campos calculados, listas y aliases; el filtro permite encontrarlos por nombre.

### Snippets y Email Subjects

- **Snippets:** panel con **New** y **Open** para administrar fragmentos reutilizables. No se abrió ni modificó ninguno.
- **Email Subjects:** panel **Subject Formatting**, configuración por destinatario (Default, Client, Carrier, Mortgage/Bank, Our Staff, Our Vendors, Carrier Vendors). Cada destino combina un preset de formato con un campo de plantilla y un control tipo wizard; hay **Save Changes** y una opción de seleccionar claim de prueba.
- Los formatos de asunto reutilizan el lenguaje de plantillas de documentos, pero no todos los campos son compatibles. El contenido depende del contexto desde el que se inicia el email; fuera de contexto del claim algunos campos quedan vacíos.
- No se guardó ningún asunto ni se seleccionó un claim de prueba.

### Descargas solicitadas

- Se intentó **Download All** y luego **Download** para una plantilla seleccionada. ClaimWizard respondió que hubo un problema descargando el archivo; no se obtuvo archivo local.
- La interfaz ofreció un enlace a Document Template User Guide y The Library lista guías públicas (incluida la guía de plantillas), pero no se siguieron enlaces externos ni se abrió el contenido.
- El error de descarga ofreció un enlace a soporte; no se contactó a nadie.

## 9. Datos y acciones excluidos

- No se anotan nombres, direcciones, emails, teléfonos, identificadores de claim/póliza, PIN, importes ni datos bancarios de FRC.
- El campo test de la plantilla estaba ligado a una lista de claims recientes; no se usó para producir un documento.
- No se abrieron documentos asociados, fichas de cliente, claims individuales, registros de pagos, portales de policyholder ni exportaciones.
- No se guardaron ni cambiaron Company Setup, portal, permisos, carpetas, workflows, reglas, eventos, snippets, asuntos, nombres de plantillas o flags.
