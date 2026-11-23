# OCS · propuesta de alcance del primer release

**Progreso técnico local T1069 (2026-11-05):** se añadió evidencia AC-14 de que checkpoints de importación y clasificación de páginas en otro tenant se ocultan igual que fuentes inexistentes para lectura, clasificación y pausa; no dejó idempotencia, review ni mutaciones. Suite integral `verify:local` PASS. El informe y Live Program son locales/ignorados por Git. Esto no cambia el alcance Release 1, no acredita staging/producción y no conecta proveedores.

**Estado:** baseline de Release 1 aprobado por el usuario del proyecto el 2026-10-25, limitado a las propuestas resumidas de Gate 1. La aprobación prioriza el flujo core y conserva los siete grupos/40 destinos en el roadmap; no ratifica automáticamente cada requisito de detalle ni habilita proveedores, conexiones o producción.
**Fuente:** grupos y módulos del handoff OCS (sección 4); límites de demo y no escritura indicados en sus secciones 2, 12 y 13; inventario visible del MVP.
**Regla:** se conservan los siete grupos y sus 40 destinos. “Después” significa fase posterior del roadmap, no eliminación. “Gated” significa que solo se habilita tras aprobación, sandbox y criterios de seguridad. Las prioridades siguientes son propuestas, no alcance firmado.

## Matriz de cobertura de navegación (40/40)

| # | Grupo | Destino visible | Vista / dominio | Propuesta | Alcance inicial y criterio observable |
|---:|---|---|---|---|---|
| 1 | Inicio | Dashboard de agencia | Dashboard | Release 1 | Indicadores derivados de claims/tareas accesibles; estados de carga, vacío y error. |
| 2 | Inicio | Bandeja de prioridades | Prioridades | Release 1 | Ordenar y filtrar pendientes por urgencia, vencimiento y responsable; abrir el registro fuente. |
| 3 | Inicio | Actividad reciente | Auditoría | Release 1 | Timeline de eventos autorizados con actor, hora, tipo y enlace al registro. |
| 4 | Claims y clientes | Claims / cartera | Claim | Release 1 | Buscar, filtrar, ordenar, paginar, crear, editar, ver, asignar y cerrar claims; alta manual o carga de póliza asistida por extracción IA en borrador. |
| 5 | Claims y clientes | Detalle de claim | Claim | Release 1 | Identidad estable, etapa, partes, propiedad/póliza, mortgage sensible, tareas, documentos, timeline y permisos. |
| 6 | Claims y clientes | Archivo de claims cerrados | Claim | Release 1 | Buscar y consultar; reabrir solo con permiso y evento auditado. |
| 7 | Claims y clientes | Perfil 360 de cliente | Cliente / policyholder | Release 1 | Tabs relacionadas funcionales y vinculadas por ID; mortgage con permisos de campo; claims y datos compartidos por política. |
| 8 | Claims y clientes | Base de datos configurable | Vistas y campos | Release 1 | Tabla con filtros, orden, columnas y vistas guardadas; permisos sobre campos/filas en backend. |
| 9 | Claims y clientes | Propiedades, pólizas y carriers | Property / Policy | Release 1 | Crear y vincular registros con validación, historial y acceso por tenant. |
| 10 | Operaciones | Tareas / To-dos | Task | Release 1 | Crear, asignar, priorizar, fechar, completar y consultar actividad. |
| 11 | Operaciones | Tablero Kanban | Task / board | Release 1 | Cambios de etapa con regla de permiso, persistencia y evento de auditoría. |
| 12 | Operaciones | Workflow / process builder | Workflow | Release 1 básico | Configurar etapas y transiciones; validar que los cambios no rompan claims activos. |
| 13 | Operaciones | Reglas y automatizaciones | Automation | Después | Catálogo editable por tenant con propuestas inspiradas en el mapa ClaimWizard de solo lectura; versionado, dry-run, límites y revisión antes de activar. |
| 14 | Operaciones | Calendario y recordatorios | Calendar / reminder | Release 1 | Vistas calendario/lista de tareas; recordatorios internos; sin envío externo inicial. |
| 15 | Comunicaciones | Email workspace | Email thread | Después + gated | Gmail intake con scopes mínimos, adjuntos allowlisted por Admin, matching explicable y descarga segura; envío solo tras aprobación y sandbox. |
| 16 | Comunicaciones | Otros emails sin relación | Unmatched email | Después + gated | Cola de drafts/notificación interna para datos sin match; asociación manual auditada; no crear clientes activos automáticamente. |
| 17 | Comunicaciones | Llamadas y SMS | Communication event | Después + gated | Evaluar historial de Vonage y WhatsApp Business; matching tenant-local, drafts de clientes/eventos y consentimiento antes de efectos reales. |
| 18 | Comunicaciones | Aprobaciones externas | Approval | Después + gated | Solicitudes, estados y evidencia; evaluar firma electrónica OCS/provider-neutral antes de sustituir DocuSign. |
| 19 | Comunicaciones | Soporte y handoff | Support case | Después | Crear ticket, asignar owner, comentarios internos y resolución auditada. |
| 20 | Expedientes y portales | Documentos por claim | Document / version | Release 1 básico | Metadatos, versiones y clasificación; carga y descarga seguras al existir storage real. |
| 21 | Expedientes y portales | Templates y mapeo PDF | Template / mapping | Release 1 básico | Campos, mapeo y vista previa con datos sintéticos; control de versión y validación. |
| 22 | Expedientes y portales | Firmas electrónicas demo | Signature request | Después + gated | Propuesta OCS de firma con consentimiento, integridad, evidencia y revisión legal; sandbox antes de live. |
| 23 | Expedientes y portales | Portal del cliente | Portal membership / publication | Release 1 básico | Login claim number + ZIP o email/teléfono + ZIP + apellido; bienvenida configurable con CTA; auth anti-enumeración y contenido expresamente publicado. |
| 24 | Expedientes y portales | Portal mitigation partner | External membership | Después | Acceso aislado a claims vinculados y contenido expresamente compartido; lectura por defecto. |
| 25 | Finanzas e inteligencia | Mirror contable · Dashboard | Finance mirror | Solo lectura | Resumen de fuente contable; reconciliación local OCS sin cambiar el sistema de origen. |
| 26 | Finanzas e inteligencia | Leads | Finance/source mirror | Solo lectura | Lectura autorizada de fuente; anotaciones/asociaciones OCS separadas de la fuente. |
| 27 | Finanzas e inteligencia | Transactions | Finance/source mirror | Solo lectura | Nunca editar origen; conciliación local versionada, actor/fecha y enlace opcional a claim. |
| 28 | Finanzas e inteligencia | Gastos | Finance/source mirror | Solo lectura | Mostrar datos minimizados y solo a roles autorizados; sin almacenar datos bancarios innecesarios. |
| 29 | Finanzas e inteligencia | Entradas | Finance/source mirror | Solo lectura | Mismo contrato de lectura y anotaciones locales; fuente de verdad contable externa. |
| 30 | Finanzas e inteligencia | Reportes y KPIs | Reporting | Release 1 básico | Consultas derivadas de datos OCS autorizados; exportación con permiso/auditoría. |
| 31 | Finanzas e inteligencia | OCS Intelligence / AI | AI invocation | Después + gated | Consola tenant-local para costos, modelos, reglas, alcance, knowledge y automatizaciones; agente con permisos por rol y acciones draft-first/aprobación humana. |
| 32 | Configuración y administración | Usuarios, roles y permisos | Identity / policy | Release 1 | Alta/invitación, membresía y permisos por tenant con denegación por defecto. |
| 33 | Configuración y administración | Branding de agencia y portal | Tenant settings | Release 1 | Nombre/logo/colores; validar dominios y evitar fuga entre tenants. |
| 34 | Configuración y administración | Integraciones simuladas | Provider connection | Después + gated | Gmail, Vonage, WhatsApp, IA y firma tras investigación oficial de capacidades/costos, secretos en vault, scopes mínimos y desconexión auditada. |
| 35 | Configuración y administración | Centro de importación | Import job | Después | ClaimWizard tenant-scoped: importación inicial y sync delta con mapping, dedupe, unmatched/conflicts queue, reconciliación, auditoría y cutover reversible. |
| 36 | Configuración y administración | Configuración offline | Offline queue | Después | Cola local protegida, conflictos y expiración; no cachear PII sensible sin análisis/consentimiento. |
| 37 | Configuración y administración | Backups y retención | Backup policy | Después | Política por tenant, retención y borrado verificable; restore probado antes de live. |
| 38 | Configuración y administración | Acceso temporal superadmin | Privileged grant | Después + gated | Alcance/razón/duración/aprobación, separación de funciones, alerta y revocación automática. |
| 39 | Configuración y administración | Superadmin OCS / agencias | SaaS administration | Después | Gestión comercial/estado/planes sin acceso a claims por defecto; soporte mediante concesión temporal. |
| 40 | Configuración y administración | Billing y créditos IA demo | Billing / usage | Después + gated | Métricas y límites; cobro real requiere decisión comercial, proveedor y controles financieros. |

## Recorrido vertical propuesto para el primer release

1. Admin crea tenant/agencia y configura branding; invita al equipo con roles mínimos.
2. Assistant o Adjuster registra policyholder, propiedad, póliza y carrier ficticios o autorizados.
3. Crea claim con ID estable, tipo/fecha de pérdida, licencia/estado y etapa inicial; valida campos obligatorios.
4. Asigna responsable y tareas; cambios de estado generan auditoría y actualizan prioridades/dashboard.
5. Añade documento/version y clasifica visibilidad como interno o publicable; la publicación requiere permiso y confirmación.
6. Policyholder autenticado consulta únicamente el claim vinculado y los documentos expresamente publicados.
7. Cierre deja historial consultable; toda modificación relevante se rastrea con actor y timestamp.

## Feedback incorporado · requisitos y fases

Los siguientes requisitos se agregan al roadmap a partir de la revisión del producto. Son propuestas de alcance; no autorizan acceso a cuentas, lectura de datos reales, gasto ni efectos externos.

| # | Requisito | Fases principales | Criterio de salida |
|---:|---|---|---|
| 1 | Alta manual o Upload Policy con extracción IA y campos de mortgage | 2, 4, 6, 8, 10 | La extracción produce valores candidatos con confianza y evidencia; persona revisa antes de guardar. Mortgage está clasificado, limitado por rol/campo y ausente de proyecciones no autorizadas. |
| 2 | Ingesta Gmail, tipos de adjuntos por Admin, matching y cola unmatched | 2, 6, 7, 10–12 | Adjuntos pasan allowlist y quarantine; matching es explicable; sin match crea draft/notificación interna, nunca cliente activo sin aprobación. Scope/costo validado antes de conectar. |
| 3 | Verificar todas las tabs del cliente | 4, 10 | Cada tab usa el registro relacionado correcto, respeta permisos y tiene carga/vacío/error; navegación cruzada y cambios relacionados cubiertos por E2E. |
| 4 | Visibilidad interno/cliente | 2, 6, 10 | Campo/documento tiene clasificación explícita; internal/draft no aparece en portal; publicar/revocar deja audit trail y pruebas negativas por tenant/cliente. |
| 5 | Agente WhatsApp Business + Claude para grupo de asistentes | 2, 5, 7, 8, 10–12 | Capacidades reales de API/grupos y políticas se verifican oficialmente; datos extraídos crean propuestas draft enlazadas, approvals, opt-in, límites, audit y kill switch por tenant. |
| 6 | Consola de IA: gastos, modelos, reglas, automatización, alcance y knowledge | 2, 8, 10–13 | Costos/cuotas y fuentes se atribuyen por tenant; admin configura allowlist/scope/versiones; alertas y stop limitan gasto y exposición. |
| 7 | Firma electrónica para reducir dependencia DocuSign | 2, 6, 10–12 | Diseño provider-neutral comparado con proveedor; consentimiento, identidad, integridad, auditoría, retención y validez legal aprobados antes de sustituir o firmar en vivo. |
| 8 | Welcome al cliente y dos métodos de portal login | 2, 6, 7, 10 | Template por agencia con CTA; claim+ZIP o email/teléfono+ZIP+apellido; evitar enumeración, limitar intentos y añadir step-up antes de documentos/acciones sensibles. |
| 9 | ES/EN, idioma y tema del dispositivo, responsive | 2, 3, 10 | Fundaciones locale/theme y tokens desde arquitectura; catálogo de traducción completo después de estabilizar features; QA de todas las rutas, formatos, tema y tamaños. |
| 10 | OCS Assistant con capacidades por rol y aprobación | 2, 5, 8, 10–12 | Tools usan permisos server-side; toda acción potencial crea draft revisable; ejecución registra aprobación/resultado, es idempotente y revocable. |
| 11 | Google/Gmail API: alcance, costos y requisitos | 2, 7, 10 | Research basado en fuentes oficiales registra scopes, cuotas, autorización, restricciones y costo vigente; decisión ADR aprobada antes de integración. |
| 12 | Vonage: historial, matching y alta pendiente | 2, 7, 10–12 | Se valida alcance oficial por producto/región; llamada/mensaje se asocia con certeza explicable; números sin match crean drafts sujetos a aprobación, no persona activa. |
| 13 | Reglas editables basadas en ClaimWizard/FRC | 1, 2, 5, 9, 10 | Reglas propuestas derivadas solo de observación autorizada de solo lectura; plantilla versionada, editable por tenant, dry-run, test, aprobación y rollback. |
| 14 | Importar y sincronizar ClaimWizard por tenant | 2, 9–13 | Camino autorizado de export/API confirmado; import inicial y sync continua son tenant-scoped, reconciliables y reversibles, con cursores, dedupe y conflictos; plan de cutover y parada de sync. |

### Restricciones de diseño para estos requisitos

- Integraciones futuras usan adaptadores, sandbox, permisos OAuth/API mínimos, secretos en servidor, consentimiento/opt-out y aprobación; el roadmap no conecta Gmail, Vonage, WhatsApp, ClaimWizard ni ningún otro servicio.
- Claims, emails, mensajes, políticas, documentos y salidas IA se tratan como información sensible. Extracción, matching y automatización generan sugerencias hasta que un actor autorizado apruebe.
- Mortgage y documentos financieros no incluyen credenciales bancarias ni datos de cheques innecesarios; portal y assistant obedecen el mismo tenant/rol/claim scope de la API.
- El mapa ClaimWizard continúa siendo de solo lectura. La importación futura queda condicionada a acceso autorizado, capacidad de export/API y revisión de términos; el FRC y otros tenants no se mezclan con OCS global.
- “Full bilingüe” se entrega tras estabilizar el producto, pero el diseño y la arquitectura deben evitar strings hardcoded desde el inicio y respetar preferencia de tema/locale.

### Criterios E2E iniciales

- **Positivo:** usuario autorizado crea claim y tarea, adjunta metadatos de documento, publica un documento demo y el usuario cliente autorizado ve únicamente ese contenido.
- **Negativo:** usuario de otra agencia, cliente no vinculado o rol sin permiso recibe denegación; no se filtra existencia ni contenido del expediente.
- **Estado/concurrencia:** transición inválida, edición concurrente, campo obligatorio ausente o documento no publicable produce error accionable sin mutación parcial.
- **Auditoría:** creación, actualización, asociación, publicación, transición, permiso denegado y cierre registran actor, tenant, objeto, acción, hora y resultado, sin duplicar contenido sensible en logs.
- **Datos y entorno:** staging/piloto usa datos sintéticos o autorizados expresamente. La demo pública nunca recoge datos reales.
- **Portal:** identidad independiente por policyholder; dos policyholders pueden compartir un claim únicamente mediante vínculo explícito y ambos ven su propio nombre.

## Decisiones que requieren aprobación

- Aprobación de Release 1 y las prioridades propuestas para cada módulo.
- Roles definitivos, restricciones por usuario, alcance de soporte/superadmin y proceso de concesión temporal.
- Campos requeridos, etapas, reglas, documentos legales, publicación al cliente y retención/borrado.
- Fuente contable, acceso de lectura, sincronización permitida, minimización y anotaciones locales.
- Región, residencia de datos, obligaciones regulatorias, seguros, contratos y política de incidentes.
- Proveedores, presupuesto, dominios, consentimientos y aprobaciones para email/SMS/firma/IA/pagos.

Hasta aprobarse, los puntos anteriores son preguntas abiertas; no habilitan cuentas, gastos, conexiones, mensajes ni tratamiento de datos reales.

### Estado de investigación de proveedores · T1062 · 2026-11-05

La consulta oficial se guarda en `OCS_PROVIDER_CAPABILITY_RESEARCH_2026-11-05.md` y el cierre de wave en `OCS_WAVE_REPORT_2026-11-05_T1062_PROVIDER_RESEARCH_GATES.md` (ambos locales/ignorados por Git). Gmail, Vonage y Claude siguen gated por scopes, cuotas, retención, costos y decisiones por tenant. Las fuentes oficiales consultadas confirman WhatsApp Cloud API para mensajería/Flows, pero no verifican la participación del agente en grupos; no presentar esta capacidad como disponible. Research no habilita scopes, cuentas, APIs o gasto. Próximo: contratos provider-neutral y simulaciones locales.

La UI de Integraciones fue actualizada en T1063 para retirar referencias de precios de Vonage como si fueran tarifas actuales, refrescar la fecha de consulta y enlazar la colección oficial de Meta; el uso en grupos permanece no verificado. Informe local: `OCS_WAVE_REPORT_2026-11-05_T1063_PROVIDER_READINESS_ACCURACY.md`.

T1064 incorporó clases de retención separadas para eventos y borradores del inbox de integraciones. Ambas aceptan holds, pero no políticas de purga ni periodos por falta de ciclo de vida y decisión legal aprobados. Migración `326`; evidencia de API, inventario y cadena integral en `OCS_WAVE_REPORT_2026-11-05_T1064_INTEGRATION_RETENTION_CLASSES.md`.

T1065 formalizó contratos locales de intake para Gmail, Google Sheets, Vonage y WhatsApp: sobre mínimo con hashes, eventos allowlistados, cero contenido persistido, dedupe por agencia/conexión y revisión humana obligatoria para asociación/draft. Todos los adapters siguen desconectados y los efectos externos permanecen deshabilitados. Informe `OCS_WAVE_REPORT_2026-11-05_T1065_PROVIDER_INTAKE_CONTRACTS.md`.

T1066 extendió AC-16 para fingerprintar 12 sinks potenciales antes/después de aprobar nueve tipos de propuestas externas. La prueba confirma ausencia de cambios en delivery, uso de IA, acciones de automatización, export, borrado de blobs y extracción; se conserva únicamente el registro/auditoría de aprobación. Esto mejora evidencia local, pero no cierra egress o verificación de staging. Informe `OCS_WAVE_REPORT_2026-11-05_T1066_AC16_EFFECT_SINK_FINGERPRINTS.md`.

T1067 añadió cobertura AC-14 para triage/resolución de eventos y rechazo de drafts del Integration Inbox. Admin A recibe paridad 404 con UUIDs inexistentes al operar sobre registros sintéticos de B; headers/cuerpo/tamaño coinciden, B permanece sin cambios y no se guardan outcomes de idempotencia en A. El criterio aún requiere más superficies y análisis temporal/CDN en staging. Informe `OCS_WAVE_REPORT_2026-11-05_T1067_AC14_INTEGRATION_INBOX_PARITY.md`.

T1068 extendió AC-14 al `PUT /v1/phone-matches/:sourceActivityId`: con versión obsoleta, un ID existente en B y otro ausente producen el mismo 412 y los mismos headers/tamaño; no se crea relación para A, no se altera B y no hay snapshots de idempotencia. La lectura de IDs extranjeros ya tenía paridad local. Informe `OCS_WAVE_REPORT_2026-11-05_T1068_AC14_PHONE_MATCH_UPDATE_PARITY.md`.
