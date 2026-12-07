# Primero aquí · OCS

OCS reúne el trabajo de una agencia de Public Adjusters alrededor de cada expediente. El personal gestiona clientes, propiedades, pólizas, documentos y tareas. El titular consulta en su Portal lo que la agencia le ha habilitado. Cada agencia tiene un entorno dedicado.

El checkpoint publicado corresponde al **23 de noviembre de 2026**. Esta guía incluye avances locales hasta el **6 de diciembre de 2026**. Para continuar el desarrollo, consulta el [plan de siguientes pasos](plan-siguientes-pasos.md), la [decisión de stack](docs/architecture/ARQUITECTURA.md) y las [reglas de desarrollo](docs/architecture/REGLAS.md).

**Para continuar el desarrollo**, empieza por el [stack](#qué-stack-usa), las [entradas web](#es-sólo-un-indexhtml) y el [recorrido de una petición desde Staff hasta la base de datos](#cómo-se-conecta-todo). El [plan inicial y las fuentes vigentes](#dónde-está-el-plan-y-cuál-manda) fijan el alcance. Para el trabajo diario, empieza por [Inicio de Staff](#empezar-el-día-en-staff). Si administras una agencia, puedes ir directamente a [permisos de operación por rol](#cambiar-los-permisos-de-operación-de-un-rol), [visibilidad de hipotecas](#cambiar-la-visibilidad-de-hipotecas-para-un-rol), [marca del Portal](#publicar-o-retirar-el-logo-de-la-agencia) o [suspensión de una membresía](#suspender-una-membresía-de-la-agencia).

## Entrada operativa actual

Desde el 1 de diciembre el personal dispone de una aplicación que puede compilarse por separado. Accede por `/staff.html` en desarrollo. En su artefacto exclusivo, la raíz abre Staff. El perfil usa la sesión del servidor, la cartera carga expedientes autorizados y el centro de importación aplica acciones con revisión. La decisión de stack y el comando reproducible están en la [arquitectura](docs/architecture/ARQUITECTURA.md). Las cifras del checkpoint que siguen están fechadas el 23 de noviembre.

En el Centro de Importación, «Estado y propuestas de ClaimWizard» permite ver la última ejecución registrada, propuestas pendientes u obsoletas y el lote al que dio lugar cada conversión. Una propuesta pendiente del origen listo ofrece «Previsualizar propuesta». Muestra la clasificación por fila y los recuentos. Una propuesta convertida enlaza al historial de su lote y, desde una fila vigente, al expediente autorizado. Los ejemplos verificados son sintéticos. La conexión al origen real requiere autorización por agencia.

El motor de veredictos y el receptor del OTP de las pruebas son sintéticos. El worker, el almacenamiento privado de la fixture, la autorización del Portal y la comprobación de los bytes forman parte del recorrido local verificado.

Para preparar una copia local revisable, ejecuta `node scripts/prepare-checkpoint.mjs` desde la raíz. Cada ejecución crea una carpeta nueva bajo `.checkpoint-publish/`. El campo `destination` indica la copia del código y `evidence` apunta al manifiesto con rutas, modos y SHA-256. Revisa `needsReview` para decidir sobre formatos de fuente nuevos. El checkpoint publicado el 23 de noviembre conserva su propia selección.

## Empezar el día en Staff

Desde el perfil de agencia abre «Inicio». El resumen y la bandeja muestran el trabajo autorizado para tu membresía. Selecciona la prioridad para abrir su tarea por ID. Puede estar vinculada al expediente, directamente a un cliente o a la agencia. Las tareas de cliente requieren acceso vigente al cliente. Al completar el trabajo y elegir «Volver a Inicio», la bandeja consulta los datos actuales y retira la tarea completada.

En la actividad reciente puedes abrir el expediente, la tarea, los metadatos del documento, la nota, la cita o la solicitud de Portal cuando aparece el enlace. Las notas archivadas conservan su estado y el calendario muestra la zona horaria de la agencia. Al volver de una fuente, el foco regresa al evento si aún está disponible. La solicitud de Portal se consulta desde Staff con su estado y su respuesta visible al cliente.

## Gestionar una tarea de cliente desde la ficha y la bandeja

En «Directorio de clientes», abre el cliente y selecciona «Tareas». Puedes crear una tarea para ese cliente aunque todavía carezca de expediente. Elige el responsable, revisa y confirma. Si se interrumpe la respuesta, vuelve al mismo cliente y elige «Consultar alta de tarea pendiente». Podrás consultar el resultado con acceso de lectura a tareas y al cliente.

Abre la tarea para cambiar el título o el responsable, completarla o reabrirla. La reapertura requiere su propio permiso y un motivo. Desde el perfil de agencia, «Bandeja de tareas» permite localizar la misma tarea en lista o tablero. Si abres el cliente desde ese recorrido, «Volver a la bandeja» recupera el filtro de partida.

En la ficha, «Documentos» reúne los metadatos autorizados. «Notas» y «Actividad» muestran los antecedentes de los expedientes de ese cliente. Si eliges un documento o una nota, comprueba el registro de origen. Al volver a una página filtrada, el foco regresa al registro cuando sigue disponible. La lectura de un documento de póliza directo requiere los permisos documentales y la visibilidad de hipotecas aplicables.

## Consultar un cliente, sus propiedades y sus pólizas

Desde el perfil de agencia, abre «Directorio de clientes». Escribe parte del nombre, busca y elige un cliente. En su ficha, selecciona Propiedades, Pólizas o Expedientes según los permisos de la membresía. Las pólizas muestran la aseguradora y sus fechas de vigencia. Los datos de contacto aparecen cuando la política de la agencia autoriza su lectura.

Desde Expedientes puedes abrir un resumen y volver al cliente. «Volver al directorio» recupera la búsqueda, su página y el foco en el cliente seleccionado. Si cambia el alcance de acceso, la búsqueda se repite desde la primera página para usar las autorizaciones actuales.

## Vincular una aseguradora a una póliza

En **Clientes → Pólizas**, abre la póliza y comprueba la propiedad. «Aseguradora registrada» conserva el nombre guardado en la póliza. Cuando existe un vínculo, la ficha muestra la identidad y la versión de la aseguradora elegida y el estado actual del catálogo.

Para asociar o sustituir la aseguradora de una póliza activa, pulsa «Elegir aseguradora». Si varias tienen el mismo nombre, comprueba su identificador y versión, incluso si están en páginas distintas. Pulsa «Revisar selección» y, tras comprobar la póliza y la aseguradora, «Confirmar vínculo». Puedes consultar las pólizas archivadas. Si otra persona cambia la póliza o la aseguradora durante la revisión, vuelve a abrirla y revisa los valores actuales.

Si se interrumpe la confirmación, elige «Comprobar actualización de póliza» en la ficha del cliente. El acuse indica la versión original confirmada. Los datos de la póliza corresponden a su versión actual. La consulta del acuse requiere permiso de escritura sobre clientes, incluso si todavía puedes leer la póliza.

## Consultar o corregir una hipoteca

En la ficha del cliente, abre «Hipotecas» para ver las de todas sus propiedades. Para consultar una sola propiedad, entra en «Propiedades» y elige «Hipotecas de la propiedad». Puedes cambiar entre registros activos y archivados. Se puede trabajar desde la ficha aunque el cliente aún carezca de expediente.

Para registrar una hipoteca, selecciona la propiedad activa en «Propiedades», abre «Hipotecas de la propiedad» y pulsa «Registrar hipoteca». Antes de confirmar, coteja la dirección y el identificador de la propiedad con el prestamista y los datos del préstamo. Si pierdes el acuse, abre la ficha del cliente y elige «Consultar resultado del alta hipotecaria» para recuperar el registro original.

Para archivar una hipoteca activa, abre su detalle, elige «Archivar hipoteca» y revisa el cambio de estado antes de confirmarlo. Para reactivarla, búscala entre las archivadas y elige «Reactivar hipoteca». La propiedad debe estar activa. La reactivación conserva el identificador de la hipoteca.

Abre el registro, comprueba la propiedad y el prestamista y elige «Corregir hipoteca». Revisa el estado del préstamo, el escrow y la fecha de última verificación antes de confirmar. Si otra persona ya modificó el registro, vuelve a abrirlo para revisar la versión vigente. Si pierdes la confirmación, selecciona «Comprobar la corrección hipotecaria» en la ficha del cliente para consultar el resultado del envío original.

Si iniciaste un alta en el Cliente360 anterior y quedó pendiente, abre la ficha del mismo cliente y selecciona «Consultar resultado del alta hipotecaria». Si el servidor confirma el alta, se abre el registro guardado. Si el sistema pide la solicitud original, regresa a la pestaña donde iniciaste el alta y busca «Resultado pendiente de registro relacionado». Allí aparece «Reintentar la misma escritura revisada» cuando la pestaña conserva la solicitud original.

La consulta requiere acceso de lectura al cliente y visibilidad de hipotecas como administrador de agencia o por la política de la membresía. La corrección requiere además escritura sobre clientes.

## Preparar un cliente para abrir un expediente

1. Desde «Directorio de clientes», elige «Crear cliente». Introduce los datos requeridos por la agencia, revisa los valores y confirma el alta. Al registrar el cliente se crea su titular principal.
2. Para corregir el nombre u otros datos permitidos, abre la ficha y elige «Corregir perfil». La confirmación utiliza la versión que revisaste. Si otro operador modificó el perfil, vuelve a leerlo y revisa los cambios sobre su versión vigente.
3. En la ficha del cliente, crea la propiedad. Si corresponde otra persona asegurada, usa «Crear titular». Al guardar, comprueba el resultado en la pestaña «Titulares». Selecciona la propiedad correcta antes de crear la póliza. Revisa cada registro y confirma. La lectura de pólizas muestra la aseguradora y la vigencia.
4. Desde la cartera, inicia el alta manual de expediente para el mismo cliente. Las relaciones activas que acabas de crear quedan disponibles para la revisión de ese expediente.

Si se pierde la respuesta de creación del cliente, vuelve al directorio con la misma membresía y pestaña y consulta el acuse original. La lectura del acuse de alta y la de una corrección del perfil siguen los permisos que corresponden a cada operación.

## Revisar una migración de valores de un campo

En el perfil de Staff, la membresía administradora con `agency.access.manage` puede abrir «Administración de campos». Comprueba la entidad, la clasificación y los roles de lectura antes de guardar una definición. Después de cambiar la clasificación, verifica el resultado desde la vista del operador que usará el campo.

Para completar valores de registros existentes, prepara una propuesta y revisa los registros y valores afectados. Usa «Guardar propuesta para revisión» y «Enviar a revisión». Un segundo administrador abre esa misma propuesta y decide si corresponde aplicar los valores. Si pierdes la confirmación al guardar, consulta el resultado del intento original antes de crear otra propuesta. La consulta permite recuperar la propuesta y continuar la revisión con el mismo identificador.

## Suspender una membresía de la agencia

Desde el perfil de administrador abre «Equipo y licencias». Localiza la membresía de la persona, comprueba su rol y el estado vigente, y abre la edición de esa fila. Selecciona «Suspendido», revisa el cambio y confirma. La suspensión retira el acceso de esa membresía a la agencia. Los demás miembros conservan sus permisos.

Si se interrumpe la confirmación, vuelve a «Equipo y licencias» en la misma pestaña y consulta el resultado pendiente. Comprueba el estado y la versión de la membresía recuperada antes de iniciar otra edición.

## Cambiar el nombre y el color del Portal

Desde el perfil de administrador de la agencia, abre «Logo y marca del Portal». Escribe el nombre que deben ver los clientes, elige un color o introduce su código hexadecimal y comprueba la vista previa. Pulsa «Guardar perfil y marca». Para comprobar el resultado, abre el Portal de esa agencia y revisa el nombre y el color que aparecen en el acceso de clientes.

Si se interrumpe la confirmación, vuelve al editor en la misma pestaña y elige «Consultar guardado pendiente». Esta opción recupera el resultado del intento original. En la prueba local con dos agencias, el cambio actualizó la primera y la segunda conservó su nombre, color y versión.

## Publicar o retirar el logo de la agencia

Desde «Logo y marca del Portal», baja a «Logo del Portal». Elige un PNG estático de hasta 256 KiB y 1024 × 1024 píxeles y pulsa «Registrar logo». El archivo queda privado en cuarentena. Usa «Consultar análisis» y, cuando el resultado sea limpio, revisa el archivo y confirma «Publicar logo». Abre el Portal de la agencia para comprobar qué imagen ven los clientes.

Si se pierde la respuesta, vuelve al mismo editor y consulta la operación pendiente antes de intentar otra publicación. «Retirar publicación» quita el logo del Portal. En el recorrido local con dos agencias, la URL pública anterior dejó de servir la imagen y la segunda agencia conservó su marca. Se utilizó una atestación de escaneo sintética.

## Cambiar los permisos de operación de un rol

En el perfil de Staff de la agencia, un administrador puede abrir «Roles y permisos», seleccionar el rol y revisar su versión actual. Marca o desmarca los permisos, pulsa «Guardar permisos» y comprueba qué se agregará y qué se retirará antes de confirmar. El cambio se aplica a las siguientes solicitudes de las membresías con ese rol en esa agencia.

Por ejemplo, al retirar sólo la escritura de tareas, un ajustador que conserva la lectura puede seguir consultando su tarea. Para recuperar los permisos anteriores, abre «Ver historial», identifica la versión que necesitas y pulsa «Restaurar como nueva versión». Esa restauración añade una entrada al historial.

Si otro administrador guardó primero, el editor carga la versión vigente. Revisa los permisos antes de preparar un nuevo cambio. Si se pierde el acuse, consulta la política vigente y el historial que presenta el editor antes de iniciar otra operación. En el paquete común de Staff, una prueba local con Chromium, PostgreSQL 17 y datos sintéticos verificó el retiro y la restauración de un permiso. Con la misma sesión, el ajustador pudo seguir leyendo tareas, recibió un 403 al intentar modificarlas y pudo guardar un cambio después de recuperar el permiso. [Estado de integración](plan-siguientes-pasos.md#siguiente-acción-concreta).

## Cambiar la visibilidad de hipotecas para un rol

Desde el perfil de administrador abre «Alcance y visibilidad». Selecciona el rol, revisa su política vigente y confirma el cambio de visibilidad. Un ajustador que ya tiene una ficha abierta conserva el acceso al cliente y pierde la pestaña hipotecaria cuando se retira ese permiso. Para recuperar una configuración anterior, abre su historial y elige «Restaurar como nueva versión». Así quedan registrados tanto el cambio como la restauración.

Si otro administrador ha modificado la política, vuelve a leer la versión y revisa la propuesta antes de confirmar. Si se pierde la respuesta al guardar, consulta el estado y el historial para saber qué versión quedó vigente.

## Consultar un reporte de expedientes y descargar su CSV

Desde el perfil de agencia, abre «Reportes de expedientes». Aplica el periodo y los filtros que quieres consultar. Los totales corresponden a los expedientes que tu membresía puede leer. Si cambias un filtro después de consultar el resumen, aplícalo antes de exportar para que forme parte de la nueva consulta.

Al preparar el CSV, revisa los filtros que muestra la confirmación. Una vez listo, descarga el archivo desde la misma membresía. El archivo de la prueba local lleva la marca de exportación sintética. Si pierdes el permiso de lectura durante la consulta, vuelve al perfil para revisar qué acciones tienes disponibles.

## Generar un PDF privado desde el expediente

En la Cartera abre el expediente y entra en «Documentos del expediente». Una vez cargada la lista, pulsa «Elegir template», selecciona la plantilla PDF y revisa los campos. Confirma con «Crear documento interno». Si se interrumpe la respuesta, vuelve al mismo expediente y elige «Consultar resultado» para recuperar el documento original.

«Ver documento» abre el archivo por su identificador. La descarga se habilita cuando termina el escaneo de ese archivo con resultado limpio. El documento generado queda interno. Para dar acceso a un titular hace falta la operación de publicación de documentos y su autorización correspondiente.

## Revisar una plantilla documental de la agencia

Desde el perfil de Staff, abre «Plantillas documentales» con una membresía que tenga `documents.templates.manage`. Elige un borrador o crea uno, escribe el contenido y asocia cada campo de la plantilla con su dato de origen. Guarda y abre la vista previa de la versión que quieres revisar. Si se pierde la confirmación al crear un borrador, vuelve con la misma membresía y consulta el intento pendiente antes de crear otro.

Para comprobar el resultado, genera el PDF de demostración de esa versión y confirma la descarga. La vista previa y el PDF usan valores sintéticos. Incorporar el archivo a un expediente, publicarlo en Portal o enviarlo al cliente requiere sus respectivos flujos documentales.

## Guardar una vista personal de Cartera

Desde el perfil de Staff, abre «Cartera de expedientes». Elige la búsqueda, el estado y el orden. En «Vistas personales», selecciona las columnas disponibles, asigna un nombre a la configuración y guárdala. Cuando regreses con la misma membresía podrás seleccionar y aplicar esa vista. Puedes editar sus preferencias o confirmar su eliminación sin modificar los expedientes.

Si se pierde la respuesta al guardar, consulta el resultado del intento original antes de crear otra vista. El servidor conserva los permisos actuales de filas y columnas. Si se retira el acceso a un campo, su etiqueta y sus valores dejan de mostrarse aunque estuviera seleccionado en la vista guardada.

## Configurar el Directorio de clientes

Abre «Directorio de clientes» desde el perfil de Staff. Elige la búsqueda, el estado, el orden y las columnas. Guarda esa configuración como vista personal para recuperarla con la misma membresía. Si el navegador pierde la confirmación, consulta el intento original antes de volver a guardar.

Puedes abrir un cliente desde la segunda página y regresar a la misma fila con los filtros activos. Para que otro operador use la configuración, publica una vista compartida y elige al destinatario. Al aplicarla, esa persona verá los clientes y campos que le permite consultar su membresía. Si un campo pierde visibilidad durante la paginación, el Directorio vuelve a la primera página con las columnas autorizadas.

## Compartir una vista de Cartera con otro operador

En la Cartera de Staff, configura la búsqueda, el estado, el orden y las columnas. Abre las vistas compartidas, asigna un nombre y selecciona la membresía destinataria. Revisa la configuración y confirma la publicación. Si pierdes la confirmación, consulta el intento pendiente antes de volver a publicar.

El destinatario puede elegir la vista recibida y aplicarla a su propia Cartera. Verá los expedientes y campos que le permite consultar su rol. El propietario puede retirar el acceso desde la vista publicada. La próxima aplicación verificará de nuevo la concesión y el destinatario conservará sus propios expedientes.

## Crear un expediente desde la cartera Staff

1. Abre la cartera y elige «Crear expediente». Busca un cliente activo al que tengas acceso.
2. Selecciona su propiedad y los titulares correspondientes. Puedes asociar una póliza de esa propiedad. Revisa los datos de la pérdida y confirma una vez.
3. Abre el expediente guardado para consultar su etapa y estado. También puedes localizarlo en la cartera buscando al cliente.
4. Si pierdes la respuesta, vuelve a entrar desde la misma pestaña con la misma membresía. Consulta el intento pendiente del cliente para recuperar el acuse. Si entretanto perdiste el permiso de escritura pero conservas acceso de lectura al cliente y al expediente, la cartera ofrece «Consultar alta pendiente».

## Revisar la bienvenida de un expediente

El alta manual de un expediente crea un borrador de bienvenida. Desde el perfil de Staff, abre «Borradores de bienvenida», busca la referencia del expediente, aplica los filtros y elige «Ver propuesta». Revisa el asunto y el contenido en español e inglés, guarda el borrador y pulsa «Enviar a revisión».

Otro operador con permiso de decisión y acceso al expediente abre la propuesta pendiente y elige «Aprobar propuesta». El titular vinculado puede leer el mensaje aprobado en español o inglés en el detalle de su expediente en Portal. «VER CLAIMS» vuelve a consultar los expedientes a los que ese titular tiene acceso y devuelve el foco al encabezado de la lista. Se verificó la publicación del mensaje dentro de Portal en un navegador con PostgreSQL local y datos sintéticos. Los envíos por correo y SMS requieren un flujo de entrega aparte.

## Corregir los datos de pérdida de un expediente

Desde la cartera abre el expediente y elige «Corregir expediente». Modifica el tipo de pérdida, la fecha o la región. Revisa los valores anteriores y propuestos y confirma la corrección. Al volver a la cartera se conserva la búsqueda. Si otro operador actualizó el expediente, vuelve a leer la versión vigente antes de revisar tus cambios.

Si se pierde la respuesta, abre el mismo expediente con la misma membresía y pestaña y elige «Consultar intento original». Así puedes recuperar el resultado original. Si el resultado sigue siendo desconocido, el bloqueo del intento requiere revisión y confirmación propias. Para corregir una región, el responsable asignado debe cumplir los requisitos de licencia correspondientes.

## Añadir un titular a un expediente existente

En la cartera, abre el expediente y elige «Titulares del expediente». La ficha muestra las personas ya vinculadas y su estado. Elige al nuevo titular entre los activos del mismo cliente. Si dos personas tienen el mismo nombre, compara el ID que aparece en la lista y en la revisión antes de pulsar «Confirmar alta de titular».

Esta operación añade una persona y conserva a las que ya estaban vinculadas, incluidas las archivadas. Si la ficha no puede verificar algún vínculo previo o ya hay diez titulares, la adición queda bloqueada. Un titular con una identidad de Portal ya habilitada puede obtener acceso al expediente. Sus permisos sobre los documentos se comprueban por separado.

## Mantener propiedades y pólizas de un cliente

En «Directorio de clientes», abre la ficha del cliente y selecciona la propiedad o póliza por su identificador. Usa «Corregir datos» para revisar los campos que cambian antes de confirmar. En una póliza puedes corregir las fechas de vigencia o dejar el vencimiento vacío. Si otro operador ha actualizado el registro, vuelve a revisar la versión vigente.

«Archivar» conserva el historial. Un expediente abierto, una póliza activa o una hipoteca activa impiden archivar la propiedad vinculada. Para reactivar una póliza, su propiedad debe estar activa. Si se pierde la respuesta al confirmar, consulta el resultado de la operación original antes de volver a editar.

## Archivar o reactivar a un titular de cliente

En «Directorio de clientes», abre el cliente y su pestaña «Titulares». Si hay dos personas con el mismo nombre, comprueba el identificador del registro. Abre el titular, elige «Archivar titular» y revisa la identidad, la versión y el efecto sobre Portal antes de confirmar.

El archivo conserva los vínculos con los expedientes y revoca las sesiones de esa persona en toda la agencia. Los demás titulares conservan sus propios accesos. Si reactivas el registro, esa persona deberá iniciar una sesión nueva. Para quitar únicamente el vínculo con un expediente, abre ese expediente y sigue el procedimiento siguiente.

## Retirar un titular de un expediente

Desde «Titulares del expediente», localiza a la persona por nombre e ID. Elige «Retirar titular» y comprueba tanto quién sale como quiénes seguirán vinculados. La ficha exige que permanezca al menos un titular. Una retención vigente o una dependencia de documentos o solicitudes puede impedir la retirada.

Al pulsar «Confirmar retiro del titular», esa persona pierde el acceso al expediente que dependía del vínculo. Conserva su sesión y los demás expedientes a los que esté autorizada. Si la conexión se interrumpe durante la confirmación, puedes consultar el resultado original desde la misma pestaña.

## Configurar el texto de bienvenida de nuevas altas

Desde el perfil de Staff, abre «Plantilla de bienvenida · ES/EN». Con acceso de lectura a expedientes puedes consultar los asuntos y cuerpos de ambos idiomas. Para modificarlos necesitas también permiso de escritura de aprobaciones. Elige los textos que recibirá un nuevo titular y usa `{{agency_name}}`, `{{claim_number}}` o `{{policyholder_name}}` donde deban aparecer los datos del expediente.

Al guardar, el alta siguiente usa la versión guardada. Los borradores anteriores conservan su contenido. Si otro operador cambió la plantilla mientras editabas, revisa la nueva versión y tus cambios antes de confirmar. Si se pierde la respuesta, el botón de reintento recupera el mismo guardado. El borrador generado sigue el proceso de revisión por otro operador antes de aparecer en el Portal del titular.

## Recuperar la confirmación de una solicitud en Portal

Si después de enviar una solicitud aparece un error de lectura, pulsa «Reintentar» en esa vista y vuelve a abrir el mismo expediente. Portal comprueba primero que todavía tengas acceso. Cuando el servidor ya confirmó el envío, aparece «Solicitud registrada» y puedes consultar «Mis solicitudes». Elige «Nueva solicitud» sólo para iniciar otra. Si el resultado del primer envío sigue siendo incierto, el control de reintento usa el contenido y la clave del intento original.

Esta recuperación usa la memoria de la sesión activa de la pestaña. Si recargaste la página o volviste a iniciar sesión, consulta primero «Mis solicitudes» para comprobar si quedó registrada.

## Consultar el horario de una cita en Portal

Abre el expediente, selecciona «Ver mensajes, solicitudes y citas» y busca «Mis citas». La fecha y la hora de inicio y fin se muestran en la zona configurada en tu navegador. El desfase GMT aparece junto a cada hora, incluso cuando cambia durante la cita. En «Mis solicitudes», el mensaje de la agencia indica la hora en su propia zona. Si estás en otra zona, las dos horas pueden referirse al mismo instante. El titular que solicitó la cita puede ver su título, horario, ubicación y estado. La descripción interna de Staff queda fuera de la respuesta de Portal.

## Vincular o sustituir la póliza de un expediente

Desde «Cartera», abre la ficha y elige «Póliza del expediente». Comprueba la propiedad y la póliza actual. Para añadir el primer vínculo o cambiar el existente, selecciona una póliza activa del mismo cliente y propiedad. Usa «Página siguiente» si necesitas más opciones. Revisa la póliza anterior, la seleccionada y la versión del expediente antes de pulsar «Confirmar cambio de póliza».

La consulta requiere acceso de lectura al expediente y al cliente. Para cambiar el vínculo también necesitas permiso de escritura sobre el expediente. Con permiso de actividad puedes usar «Historial del vínculo». Los documentos de origen conservan la póliza a la que pertenecían cuando se registraron.

Si pierdes la confirmación, vuelve al mismo expediente desde la misma pestaña y usa «Consultar intento original». Si otro operador ha cambiado la póliza entretanto, la ficha muestra el vínculo vigente y distingue ese estado del resultado del intento original.

## Desvincular la póliza sin reemplazarla

Abre el expediente en la cartera y entra en «Póliza del expediente». Si tiene una póliza vinculada y dispones de permisos de escritura, elige «Desvincular póliza». Comprueba la propiedad en la ficha y revisa la póliza actual, la versión y el cambio a «Sin póliza». Al pulsar «Confirmar desvinculación», la ficha y el perfil del cliente reflejan la retirada del vínculo. La póliza sigue en el directorio y sus documentos conservan su procedencia. Un borrador de esa póliza deja de ofrecer el expediente como destino.

Si pierdes la respuesta, vuelve desde la misma pestaña al mismo expediente y pulsa «Consultar intento original». El historial registra la desvinculación una vez.

## Reasignar el responsable de un expediente

Desde la cartera, abre la ficha y elige «Reasignar responsable». La ficha muestra el responsable actual, la región y la versión del expediente. Selecciona un miembro elegible o pulsa «Más responsables» para ver la página siguiente. Revisa el traspaso y pulsa «Confirmar reasignación». Se requiere el permiso de asignación de la agencia. Si cambian la versión del expediente o las condiciones de licencia, actualiza la lista y revisa la selección de nuevo.

Si la agencia limita el acceso a los expedientes propios, al ceder uno puedes perder acceso a su ficha. Si conservas acceso y se interrumpe la conexión durante la confirmación, vuelve a la ficha desde la misma pestaña y membresía y elige «Consultar reasignación». La recuperación comprueba el resultado del envío original.

## Revisar un borrador de workflow

Desde el perfil de Staff, abre «Workflow Studio» con una membresía que tenga `workflows.manage`. En «Borradores de agencia», busca la propuesta y elige «Ver configuración». Revisa la etapa inicial, las transiciones y los documentos que exige cada una. «Validar conectividad» comprueba que se pueda llegar a las etapas del borrador. El expediente conserva su etapa durante esta revisión.

Una membresía con gestión y publicación puede elegir «Publicar propuesta», pulsar «Revisar cambios» y leer por última vez la configuración antes de «Confirmar publicación». Quien sólo tramita expedientes consulta las transiciones permitidas desde Cartera. En el ensayo local, un expediente existente conservó la versión 2 y uno nuevo recibió la versión 3. El operador pudo tramitar el nuevo expediente con sus permisos de Cartera después de perder los permisos de Studio.

## Qué versión de workflow recibe cada expediente

Al dar de alta un expediente, la API selecciona la última versión publicada por su agencia y guarda el identificador del workflow, la versión y la etapa inicial. Por ejemplo, un expediente creado con la versión 3 sigue usando sus etapas aunque la agencia publique la versión 4. El siguiente expediente se abre con la versión 4. La auditoría del alta registra la versión elegida.

El gestor puede validar en Studio si se puede llegar a cada etapa del borrador. Esa vista previa evalúa el diseño del proceso. Al tramitar un expediente, Cartera consulta sus documentos y comprueba las condiciones de la transición para el operador actual. [Alta de expedientes y transiciones en la API](server/app.js) · [Lecturas de Studio](src/staff-workflow-reader.js)

## Restaurar una configuración anterior del workflow

En el historial de Studio, comprueba el ID del workflow y el número de versión. Dos workflows de la misma agencia pueden tener una «Versión 1». Abre «Ver configuración» y revisa la etapa inicial, las transiciones y los requisitos documentales de la versión que quieres restaurar.

Con permisos de gestión y publicación, elige «Revertir a esta versión» en una versión anterior del workflow y revisa su ID antes de confirmar. La restauración crea una versión nueva para las próximas altas. Por ejemplo, si la versión más alta en la agencia es la 3, restaurar una configuración anterior crea la versión 4. Los expedientes ya abiertos siguen usando sus versiones originales.

## Cambiar la etapa de un expediente abierto

Abre el expediente desde la cartera y entra en «Flujo del expediente». Ahí se muestran la etapa actual, la versión del workflow fijada al crear el expediente y los documentos que faltan para cada transición. Selecciona un paso habilitado, revisa el destino y confirma el cambio. Si otra persona modificó el expediente, actualiza el flujo y revisa otra vez la transición.

Si la respuesta se pierde, vuelve desde la misma pestaña al expediente y pulsa «Consultar cambio pendiente». Esta consulta requiere los permisos vigentes del comando. Si el servidor aún desconoce el resultado, puedes esperar o revisar el bloqueo del envío pendiente. Al confirmar el bloqueo, el servidor impide que una petición tardía aplique la transición. Si la operación ya se había confirmado, recupera el resultado guardado.

## Cerrar y reabrir un expediente

En «Flujo del expediente», revisa la transición de cierre y confirma tras comprobar el expediente. En la cartera puedes combinar la búsqueda con el filtro «Cerrados» para encontrarlo de nuevo.

Para reabrirlo, elige una etapa permitida por su workflow e introduce el motivo. Revisa el motivo antes de confirmar. El servidor exige la capacidad `claims.reopen` además de la escritura del expediente. Si se pierde la respuesta, consulta el intento desde la misma membresía con sus permisos vigentes. El registro de auditoría indica que el operador aportó un motivo. El diario local de recuperación conserva la referencia del intento y omite el texto del motivo.

## Convertir una propuesta de ClaimWizard en Staff

1. Desde el Centro de importación, abre «Estado y propuestas de ClaimWizard». Elige una propuesta pendiente y pulsa «Previsualizar propuesta». El resumen indica las filas elegibles.
2. Entra en conversión para ver el número de expediente y el nombre propuesto. Selecciona las filas que vas a importar. Para cada una, elige crear un cliente o busca y selecciona un cliente activo de la agencia.
3. Revisa las filas elegidas y el destino de cada una. Al confirmar se crea un borrador de lote. El acuse identifica el lote y el número de filas aceptadas. El alta de expedientes requiere después enviar el lote y obtener la aprobación de otro operador.
4. Si se interrumpe la conexión, conserva la pestaña. Al recargar, entra con la misma membresía y pulsa «Consultar acuse original». Si aparece el lote, conserva su referencia. Si todavía se desconoce el resultado, puedes consultarlo otra vez o revisar la cancelación. Confirmar la cancelación impide que una petición tardía cree el lote. Si el servidor ya lo había creado, devuelve el acuse de creación.
5. Para continuar, localiza el lote en la lista de lotes del Centro de importación. El solicitante revisa y envía el borrador. Otro operador autorizado abre el lote pendiente y revisa la decisión.

El navegador guarda en la sesión de la pestaña la referencia mínima del intento. La recuperación por esa referencia requiere conservar el almacenamiento de la pestaña. La prueba local utiliza datos sintéticos.

## Localizar filas fuera de un lote

En «Estado y propuestas de ClaimWizard», selecciona «Con filas fuera del lote». El servidor busca en todas las propuestas accesibles de la agencia antes de paginar. Abre la conciliación de una propuesta y consulta el número de fila, la clasificación que tenía al convertir y si entró en el lote. Al volver se conserva la página y el filtro. Para encontrar también propuestas pendientes o convertidas por completo, vuelve a «Todas las propuestas».

Para las conversiones históricas que sólo conservan recuentos, puedes saber cuántas filas quedaron fuera. Su identidad y clasificación individual siguen siendo desconocidas. Para resolver una omisión con evidencia individual:

1. Abre «Consultar resolución de fila». Si ya hay un vínculo, verás quién lo registró, la fecha UTC, el lote y la versión aplicada en ese momento.
2. Pulsa «Elegir lote de destino». Busca entre las páginas de lotes aplicados de revisiones posteriores. Revisa los identificadores, la generación y la versión del lote antes de pulsar «Confirmar vínculo».
3. El servidor compara el identificador estable de origen y la trazabilidad de la fila aplicada. Si hay una coincidencia única, devuelve el ordinal de destino y conserva el acuse. Si se pierde la respuesta, usa «Consultar vínculo original» o vuelve a abrir esa fila tras recargar. Una reversión posterior conserva el acuse como evidencia histórica.

## Registrar una excepción antes de crear un lote

1. Abre una propuesta pendiente de ClaimWizard y pulsa «Previsualizar propuesta». En una fila inválida o en conflicto, selecciona «Consultar excepción de fila».
2. Pulsa «Revisar registro de excepción». Comprueba el número de fila, la clasificación y las versiones de origen y mapeo. «Confirmar registro» guarda la revisión. El expediente y el lote se mantienen como estaban.
3. Si se pierde la respuesta, pulsa «Consultar acuse». Para volver más tarde, entra en «Con excepciones registradas» y abre «Ver historial de excepciones registradas». Allí figuran el operador, la fecha y la revisión que sustentó cada registro, incluso si la propuesta ya tiene lote o el origen ha avanzado.

## Comprobar si una fila falta en una extracción completa

El ensayo local recibe dos constancias sintéticas de fin de exportación y lee las propuestas de una base PostgreSQL de pruebas. Para reproducirlo, configura `OCS_TEST_PG_BIN` con el directorio de binarios PostgreSQL 17 y ejecuta `OCS_TEST_FILE=claimwizard-coverage-rehearsal.test.js node server/test/run-api-tests-native-disposable.mjs`. El runner crea la base temporal, prepara las páginas e invoca `node scripts/review-claimwizard-coverage.mjs`. La prueba contiene un ejemplo completo de la entrada JSON por stdin.

Desde el esquema 486, el adaptador sintético puede entregar `exportEnd` en la página terminal de ClaimWizard. El callback de staging debe pasarlo a `stageProviderImportReviewProposal`. El worker comprueba que quedó guardado, coteja el conjunto de páginas y avanza el cursor dentro de la misma transacción. Una generación cerrada permanece detenida hasta iniciar otra.

Para leer dos constancias guardadas en la base de pruebas del ensayo, pasa por stdin a `node scripts/review-claimwizard-coverage.mjs` un objeto JSON con `agencyId`, `previousGeneration` y `currentGeneration`. El runner `OCS_TEST_FILE=claimwizard-export-end-worker.test.js node server/test/run-api-tests-native-disposable.mjs` reproduce el cierre, el fallo intermedio, la recuperación y la lectura desde un proceso nuevo.

Con ambos cortes verificados, el comando devuelve la propuesta y el ordinal de cada fila única ausente. Una discrepancia de cobertura devuelve un motivo y código de salida 1. El contrato con la agencia debe establecer cómo acredita el proveedor el final de la extracción y qué significa una baja.

### Revisar dos exportaciones en Staff

En «Estado y propuestas de ClaimWizard», un administrador puede pulsar «Preparar siguiente generación» después del cierre de la extracción vigente. Revisa la generación y el punto de control antes de confirmar. El acuse sigue visible al recargar. El worker consume la solicitud y comienza la siguiente generación desde el cursor inicial.

Con dos generaciones cerradas y los permisos de lectura correspondientes, incluida la visibilidad de Mortgage, elige la «Generación cerrada anterior» y pulsa «Comparar exportaciones cerradas». La consulta muestra las referencias por propuesta y número de fila. Las identidades ausentes que aparecían varias veces en el corte anterior tienen un recuento separado. El operador puede avanzar y retroceder por las páginas. La comparación sirve para revisar discrepancias y conserva los expedientes.

## Leer la versión de origen en una propuesta

Abre la previsualización de ClaimWizard. Si una fila tiene historial, verás si la versión declarada coincide con la anterior, cambió o es desconocida, junto al estado del lote anterior. Un lote aplicado tiene prioridad. Si todos están revertidos, se utiliza una coincidencia de versión cuando existe y, en su defecto, el historial más reciente. Una etiqueta coincidente acredita la coincidencia del identificador de versión. Los campos del expediente pueden haber cambiado. La revisión conserva su propio criterio de elegibilidad.

## Verificar una corrección posterior

En «Con excepciones pendientes», abre el historial de la propuesta y pulsa «Verificar corrección» en la fila. Si la referencia de origen falta o aparece más de una vez, Staff indica el motivo y mantiene la excepción pendiente.

Para una referencia única, elige un lote aplicado de una revisión posterior. Comprueba el lote, su versión y el punto de control antes de pulsar «Confirmar verificación». OCS encuentra el ordinal correspondiente por su identidad y comprueba que quedó incluido en el lote. La propuesta original puede seguir sin lote.

Puedes recuperar el acuse desde «Con correcciones verificadas». Verás quién verificó el vínculo, cuándo, en qué versión del lote y con qué ordinal de destino. Si el lote se revierte después, el acuse conserva la verificación histórica. Una propuesta puede aparecer en ambas bandejas cuando tiene filas en estados distintos.

Desde el acuse, pulsa «Consultar estado del lote». Comprueba el ordinal de destino y compara la versión verificada con la actual. Si aparece «Revertido», la verificación sigue documentando lo que el operador comprobó en aquella fecha. Vuelve a la excepción para consultar el acuse original.

## Qué es y para quién

OCS, Optimus Claims System, aspira a ser la plataforma operativa de agencias de Public Adjusters: desde cliente, propiedad y póliza hasta claim, workflow, tareas, documentos, comunicaciones, aprobaciones y portales. Debe conservar trazabilidad y autoridad real sobre cada dato y efecto.

Cada agencia es un tenant con **entorno dedicado**. El control plane gestiona despliegues y operatoría global sin acceso implícito al contenido de clientes. La condición de superadmin no concede acceso general a claims; el soporte privilegiado debe ser temporal, acotado y auditable.

## ¿Es sólo un index.html?

OCS nació como una demo estática centrada en `index.html`. Esa entrada aún carga `src/bootstrap.js` en desarrollo. Para trabajar en la aplicación de personal, empieza por `staff.html` y `src/staff-entry.js`. Su compilación independiente excluye el arranque de la demo y escribe la entrada de Staff como `index.html` en el paquete generado. [Entrada de desarrollo](staff.html) · [Configuración del paquete Staff](scripts/vite.staff.config.js).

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

La validación local del Directorio cubrió crear un cliente por teclado, recuperar el acuse tras una interrupción, abrir su tarea diaria y registrar, archivar y reactivar una hipoteca. En la cartera también se verificó el regreso a la fila del expediente tras consultar su flujo. Para reproducir los recorridos y conocer el paquete utilizado, consulta el [plan vigente](plan-siguientes-pasos.md).

Hay código y evidencia local para clientes/claims/propiedades/pólizas/carriers, permisos y sesiones, tareas/checklists/tablero/calendario, workflows, documentos y generación, aprobaciones, vistas compartidas, portales, reportes, configuraciones, finanzas de lectura, importación y control de recursos/worker/backup. La amplitud no equivale a aceptación integral de cada módulo.

T2370 añadió prueba duradera de creación original de propuestas y cierre futuro. T2371 conectó CSV/preview con creación revisada de draft Staff y recuperación. T2372 añadió revisión completa del lote persistido: decisiones de cliente, UUID/versión, propiedad/claim/titulares/Mortgage/customfields y estados terminales. Estos tramos tienen pruebas locales identificadas.

En el checkpoint del 23 de noviembre, T2373 tenía 20 pruebas de modelo. El 1 de diciembre se comprobó el ciclo de envío, cancelación, decisión y reversión en Chrome con dos sesiones y PostgreSQL local. Aprobar aplica el lote en la misma transacción. El piloto también procesa archivos de más de 100 filas en lotes revisados. En PostgreSQL, un CSV de 105 filas produjo lotes de 98 y 4 filas elegidas. La aceptación del módulo 35 aún requiere comprobar sincronización incremental, bajas, excepciones y corte reversible con un origen autorizado.

La evidencia del piloto figura en el [plan actual](plan-siguientes-pasos.md). Los resultados del checkpoint de noviembre están en [VALIDACION.md](docs/checkpoints/2026-11-23/VALIDACION.md). [COBERTURA-40-DESTINOS.md](docs/checkpoints/2026-11-23/COBERTURA-40-DESTINOS.md) preserva los criterios, sin marcar módulos productivos por tener tests parciales.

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

En Staff, `src/staff-entry.js` abre el recorrido elegido y entrega a la vista el cliente de API de la agencia seleccionada. Al abrir la Cartera, la vista solicita los expedientes autorizados. Fastify valida la sesión y los permisos antes de consultar PostgreSQL. Las operaciones que cambian datos registran la auditoría correspondiente. Para documentos, los archivos quedan en almacenamiento privado y los workers procesan la cuarentena. Las credenciales de proveedores corresponden al servidor. [Entrada de Staff](src/staff-entry.js) · [Cartera](src/staff-entry-portfolio.js) · [API de la agencia](server/app.js).

Los UUID vinculan cliente/propiedad/póliza/claim, no nombres. Una subida entra en cuarentena y no es publicable por defecto. Un preview no aplica cambios. El solicitante no se autoaprueba; una respuesta incierta no se reenvía automáticamente. Owner/rol/sesión vigentes se comprueban antes y después del trabajo asíncrono.

## Cuatro decisiones humanas que no deben preguntarse otra vez

1. Entorno dedicado por agencia.
2. El cliente elige entre sus canales verificados disponibles para el login inicial del Portal.
3. Si Mortgage está oculto, `documents.write` solo no permite metadata/intake `policy_source`; exige Admin o visibilidad Mortgage.
4. Las tres propuestas base de Gate 1 fueron aprobadas.

D14–D19 conservan sus pendientes: autoridad global, IdP/MFA, reloj/frescura, cloud/regiones, continuidad y presupuesto/proveedores. El registro de operadores D14 no decide la fuente financiera. No inventar decisiones, conexiones, costos ni evidencia de producción para cerrar gates.

## Primer trabajo del siguiente desarrollador

Reproducir la entrada Staff con `npm run verify:staff`. Para trabajar un expediente, abre la cartera y selecciona Tareas o Documentos. Puedes crear una tarea y revisarla después para cambiar el título, prioridad, vencimiento UTC, responsable o estado, o reabrirla con motivo. La creación, la transición y el alta de metadatos tienen recuperación de acuse. El envío del archivo a cuarentena es un paso separado. Si el navegador pierde la respuesta al enviar el archivo, vuelve al expediente en la misma pestaña y pulsa «Consultar acuse del envío». Staff identifica la primera versión aunque otra la haya reemplazado. Si el intento sigue sin confirmar, un operador con permiso de escritura puede revisar su cancelación. Un documento limpio apto para compartir permite seleccionar un titular activo vinculado y confirmar el acceso. En Import Center, selecciona el tramo del CSV, revisa duplicados, propone el borrador y continúa con otro operador para aprobarlo. Consulta las brechas del [plan vigente](plan-siguientes-pasos.md). El checkpoint del 23 de noviembre conserva el diagnóstico original del WIP.
