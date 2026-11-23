# OCS · Registro de decisiones humanas para producción

Documento de trabajo local. Está ignorado por Git y no se publica. Aprobar una opción aquí sirve para implementar el gate correspondiente; no autoriza conectar cuentas, contratar servicios, gastar dinero ni publicar.

## Decisiones pendientes

| ID | Decisión requerida | Opciones a confirmar | Propuesta de trabajo | Qué desbloquea |
|---|---|---|---|---|
| D-14 | Autoridad y ubicación del registro global de operadores | OCS Control Plane dedicado; autoridad externa administrada por la compañía; otra | Registro único en `ocs_control`, separado de las bases de agencias, con operatoría auditada y sin acceso directo al contenido de claims | Identidad global, inventario tenant y autoridad de despliegue |
| D-15 | IdP de empleados y política de autenticación | Google Workspace, Microsoft Entra ID, Okta u otro IdP OIDC; definir MFA/step-up ACR/AMR por acciones sensibles | Un IdP corporativo con MFA obligatorio; step-up para operaciones privilegiadas, exportaciones, cambios de acceso y decisiones de credenciales | Sesiones de staff productivas y gate de autenticación |
| D-16 | Frescura de atestaciones y reloj confiable | Definir edad máxima por clase de recurso y proveedor de tiempo confiable | Política corta para recursos activos; rechazar evidencia futura, vencida, sin firma o con generación distinta | Readiness de recursos, leases y admisión de runtimes |
| D-17 | Cloud, jurisdicción y ubicación de datos | AWS/Azure/GCP u otro; región(es); ubicación de backups | **Topología ya aprobada:** entorno dedicado por agencia; compartir únicamente control plane sin datos de claim. Falta elegir proveedor, regiones y ubicación de backups. | Manifiesto firmado, recursos dedicados, storage, DB y restore por agencia |
| D-18 | Continuidad y operación | RPO, RTO, retención por clase, legal hold, responsable de guardia y escalamiento | Aprobar objetivos por severidad; no aplicar borrados genéricos a auditoría, evidencia o litigios; nombrar owner de incidentes | Backup/restore real, retención, on-call, monitorización y recuperación |
| D-19 | Presupuesto y proveedores | Aprobar proveedor, región, límites y presupuesto para email, SMS/voz, AI, scanner, storage, e-sign y observabilidad | Mantener cada proveedor deshabilitado por defecto; aprobar por servicio y tenant, con límites mensuales y revisión humana de acciones | Composición runtime, secretos, workers, canales externos y medición de costos |

### Evidencia local adicional para D-19 (T1334 · corte público 2026-11-07)

- Se consultaron precios públicos oficiales para Gmail API, Claude, Vonage SMS/Voice/Verify/10DLC, DocuSign Developer y el modelo de cobro de S3. Escenarios, supuestos y límites en `OCS_WAVE_REPORT_2026-11-07_T1334_D19_PUBLIC_COST_SNAPSHOT.md`.
- Referencias aritméticas: 10k SMS US de un segmento ≈ USD 121–131 con precio base “desde” y carriers ejemplo; 10k extracciones de IA con 15k tokens de entrada + 2k salida ≈ USD 25 Haiku 5.5 / USD 500 Sonnet 5.5 global; 1k minutos de voz ≈ USD 15.38 al mínimo publicado. No son cotizaciones ni presupuesto.
- Gmail API indica 80M unidades/día sin cargo adicional actualmente; futuros detalles de cobro por exceso se publicarán en 2026. Esto no incluye licencia de Workspace ni la preparación/verificación de OAuth/security assessment.
- No es posible consolidar costo mensual de OCS sin volumen por tenant, proveedor/región, retención/transferencia, RPO/RTO, canales y modelo aprobados. D-19 continúa pendiente y ningún servicio quedó autorizado para conexión o gasto.

### Evidencia local para D-19 (T1235 · 2026-11-06)

- Gmail: cuotas nuevas publicadas desde 2026-05-01; 80M unidades/día sin costo adicional, con detalles de cobro por exceso todavía pendientes en la fuente consultada. `gmail.readonly`/`modify`/`compose` son scopes restringidos y datos restringidos transmitidos o almacenados en servidores requieren security assessment para apps aplicables. Push requiere Pub/Sub, renovar watch como máximo cada 7 días y reconciliar con history/polling. Fuentes oficiales y alcance completo: `OCS_WAVE_REPORT_2026-11-06_T1235_PROVIDER_RESEARCH.md`.
- Vonage: Voice API lista llamadas con paginación (máx. 100), y Reports API cubre CDR históricos hasta 13 meses; los reportes tienen cargos por registro, Messages/WhatsApp añade cargos por canal/proveedor y fees que dependen de país/categoría. Los importes de dashboard/pricing negociados faltan; no estimar gasto a partir de ejemplos o precios “desde”. Ver fuentes/caveats en el informe T1235.
- Estado: la consulta no autoriza integración, credenciales, compras ni gasto. Para resolver D-19 todavía se requiere decisión de proveedores/canales permitidos, presupuesto y topes por tenant, política de cuerpos de mensajes/retención, custodia de secretos y autorización de despliegue.

## Decisiones ya registradas

- Entorno dedicado por agencia.
- En el login inicial del portal, la persona elige entre canales verificados disponibles.
- Mortgage/D13: `documents.write` no basta para registrar metadata ni recibir `policy_source` cuando Mortgage está oculto; se requiere Admin o visibilidad Mortgage.
- Gate 1 (tres propuestas) fue aprobado.

## Gates técnicos que no requieren inventar decisiones

El corte vigente T1623 muestra **0 PASS, 38 BLOCKED y 7 NOT VERIFIED** de 45 gates con el entorno productivo vacío. Los bloqueos corresponden a configuración, autoridad/registro, cobertura de backup, composición y bindings de workers/mantenimientos y sus leases. Los gates no verificados incluyen paridad de esquema DB, IdP, custodia de secretos, storage privado, restore real, operación/monitorización y aprobación de release. Una vez aprobadas D-14–D-19, el equipo debe implementar y probar estos controles con recursos autorizados; no se deben marcar listos mediante valores de prueba.

## Estado de autorización

No se ha autorizado usar cuentas existentes, guardar credenciales, conectar Gmail/Vonage/Google Sheets/Claim Wizard/Airtable/Resend/DocuSign, aprovisionar cloud, enviar mensajes o modificar GitHub Pages. Los cambios locales siguen siendo ficticios y reversibles.
