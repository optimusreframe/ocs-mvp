# Documentos y Template Engine

## Rutas

1. **The Library** publica guías de producto, worksheet de fases/acciones, guía de plantillas, guía de archivado email/SMS y guías legales/recursos externos.
2. **Admin → Templates → Document Templates** administra plantillas DOCX y configuración de salida.
3. **Admin → Templates → Snippets** ofrece fragmentos reutilizables.
4. **Admin → Templates → Email Subjects** define asunto por destinatario usando presets o formato custom.
5. **Default File Folders** configura carpetas por sección funcional.
6. Portal Configuration puede habilitar la exposición de documentos/fotos mediante cargas de archivos del cliente.

## Flujo de plantilla observado

```mermaid
flowchart LR
  A[Seleccionar plantilla DOCX] --> B[Ver título, fecha y archivo]
  B --> C[Elegir Active]
  C --> D[Elegir salida PDF]
  D --> E[Insertar/consultar tokens]
  E --> F[Validate Template]
  F --> G[Elegir registro de prueba]
  G --> H[Test Template]
  H --> I[Descargar o generar documento]
  E --> J[Let The Wizards Do It]
  C --> K[Save]
```

El diagrama representa las acciones visibles, no un recorrido ejecutado. “Let The Wizards Do It”, validación, test y Save no se pulsaron.

## Configuración visible

| Área | Elementos observados |
|---|---|
| Lista | Buscar plantillas, seleccionar y Download All. |
| Plantilla | Título, fecha de última actualización, estado Active, salida PDF, DOCX adjunto. |
| Campos | Mostrar/ocultar catálogo; filtro; campo de prueba; tokens agrupados por entidad y descripción. |
| Verificación | Validate Template; selector Recent Claims; Select Test Record; Test Template. |
| Gestión | Close, Save, Download, Delete, Let The Wizards Do It. |
| Snippets | New y Open. |
| Email Subjects | Preset/custom por destinatario, campo de formato, asistencia wizard, selector de claim de prueba y Save Changes. |

## Modelo de tokens

El catálogo mostró ~457 nombres entre campos, alias y variantes de capitalización. Incluye familias para Agent, Appraiser, Association, Client, Company, Claim, Court, Insurance, Loss, Personnel, Property, Property Management, Settlement y User. Las variables abarcan nombre/dirección/contacto, personal, aseguradora/póliza, pérdida, fechas, cálculos de pagos/settlement y salutation. Se excluyeron del documento nombres de campos de cuenta bancaria/hipoteca y todos los valores personales.

Ejemplos esquemáticos no asociados a FRC: `Claim.fileId`, `Client.fullname`, `Insurance.claimnumber`, `Loss.date`, `Settlement.rcv`. El formato soporta campos de contexto, aliases, listas y modificadores; la guía enlazada indica que no todos los campos se soportan para asuntos de email y que fuera del contexto del claim los campos específicos de claim pueden quedar vacíos.

## Plantillas FRC visibles

Se vieron tres entradas categorizables como un acuerdo y dos variantes de Letter of Representation. El archivo adjunto de la selección mostraba tipo DOCX; no se leyó su contenido.

## Resultado de descarga

`Download All` y `Download` individual devolvieron el error “There was a problem downloading the file.” No quedó un archivo local. No se contactó soporte. No se intentó acceder a endpoints ni extraer recursos por otra vía.

## Mejoras de producto sugeridas para OCS

- Vista previa alimentada por expediente sintético, nunca por registros reales en el constructor.
- Separar estado de plantilla, mapeo de campos, reglas de salida, validación y versión/publicación.
- Mostrar compatibilidad de token por canal/documento y contexto, con errores al guardar y cobertura de campos.
- Render de prueba seguro con fixtures inventados y diff antes/después.
- Descarga confiable con checksum, versión y estado claro; no dejar un botón de descarga que falla sin diagnóstico accionable.
- Proteger tokens sensibles con permisos de campo y masking; diseñar una plantilla pública y una personalizada con versionado.
- Validación sin seleccionar claims de producción y con reemplazo de campos requeridos/optional.

## Qué se puede afirmar del funcionamiento y qué queda sin verificar

**Observado en pantalla:** las plantillas son DOCX con metadatos de título/fecha/estado y una opción de salida PDF. La interfaz permite inspeccionar un catálogo de tokens, abrir su panel de campos, filtrar variables, validar la plantilla, seleccionar un registro de prueba y ejecutar un test. Las acciones de gestión visibles son activar/desactivar, descargar, guardar, eliminar y pedir asistencia automatizada. En otra pestaña se administran snippets; en Email Subjects se elige destinatario y formato preset/custom.

**Modelo funcional inferido (no se ejecutó):** el DOCX es la fuente de diseño; los tokens interpolan datos del contexto del claim; la configuración de salida produce DOCX o PDF; el documento generado sería archivado bajo el claim y la clasificación de carpetas predeterminada. Los asuntos reutilizan parte del lenguaje de plantillas, pero tienen compatibilidad más acotada. La pantalla no permite confirmar desde solo lectura si una plantilla puede elegir carpeta destino, si hay reglas por fase/rol, o si un documento creado se adjunta automáticamente a email/portal. Hay que tratar esas relaciones como preguntas de descubrimiento, no como capacidades confirmadas.

## Mapeo de datos que expone la UI

El catálogo funciona como diccionario de campos/tokens agrupado por entidad, con nombres/aliases y filtro. Las familias enumeradas permiten mapear claim, cliente, agencia, aseguradora, pérdida, propiedad, personal, settlements y usuario. El panel de prueba muestra un campo de valor de ejemplo, pero no se usó con datos de producción. No se vio una matriz visual de “token → campo de origen → regla de transformación → canal”; por ello, la cobertura real, nulabilidad, formato y permisos deben validarse con fixtures ficticios antes de diseñar una importación.

## Propuesta de flujo documental OCS

1. **Diseño:** seleccionar plantilla base DOCX/HTML o iniciar de cero; registrar nombre, tipo, jurisdicción, idioma, owner y finalidad.
2. **Mapeo:** arrastrar campos tipados desde un diccionario OCS versionado, con formato/transformación explícitos, fallback para nulos y condición de visibilidad; indicar requerido/opcional y sensibilidad.
3. **Configuración:** elegir formato de salida, carpeta destino, nombre del archivo, reglas de generación manual/por fase, destinatarios permitidos y si se puede exponer al portal.
4. **Prueba segura:** renderizar con expedientes sintéticos preinstalados; comparar salida y lista de tokens resueltos/faltantes sin cargar un expediente real.
5. **Validación:** errores bloqueantes (token inexistente, campo requerido vacío, tipo incompatible), advertencias (campo opcional, compatibilidad de canal) y vista previa de páginas.
6. **Publicación y control:** versionado inmutable, aprobación por rol, historial de cambios, rollback y estado draft/active/retired.
7. **Generación y archivo:** registrar actor, plantilla/versión, contexto demo/real, resultado, destino, checksum y errores; respetar permisos de descarga, portal y retención.

Estas propuestas son diseño para OCS, no funciones comprobadas de ClaimWizard. No se probaron Validate/Test/Let The Wizards Do It, Save/Delete ni selección de registro porque podrían ejecutar procesos o modificar datos. La app estaba autenticada y los datos de la lista de prueba pueden ser registros reales.
