# ADR-0004: Documentos, fuentes externas y efectos públicos

- **Estado:** baseline de producto/seguridad aprobado en Gate 1 (2026-10-25); arquitectura de producción y proveedores pendientes.
- **Fecha de actualización:** 2026-10-25.
- **Aprobación:** usuario del proyecto aprobó el baseline resumido; su cargo formal no se indicó. No se autorizan proveedores ni gasto.
- **Revisores de producción:** seguridad, operaciones y producto.

## Baseline aprobado

- Datos de cuentas conectadas se importarán por tenant y con permisos mínimos. Google Sheets permanece read-only; ClaimWizard podrá entrar en una migración/sincronización de lectura por tenant, sin write-back en esta etapa.
- Email, SMS, llamadas, WhatsApp, firmas, pagos, notificaciones e IA no producen efectos externos por defecto. Una acción pública debe ser un borrador visible, revisable y aprobable; ejecución requerirá una autorización adicional por canal/tenant.
- Documentos internos/restringidos no aparecen en el portal. Publicación es una acción separada y auditada, con un destinatario policyholder ligado al claim.
- Datos binarios quedan privados y en cuarentena hasta verificar tipo, integridad y escaneo. El origen/proveedor no se trata como confiable por sí mismo.
- Anotaciones de conciliación viven en OCS y no alteran el origen financiero.

## Evidencia actual del spike local

- API admite metadata y bytes PDF/JPEG/PNG en almacenamiento privado local, con estado inicial `quarantined/pending`; lectura interna y portal exigen estado limpio, autorización y comprobación de tamaño/hash. Un scan oficial no está disponible en la suite; un resultado synthetic no sustituye firmas antivirus frescas.
- Publicar/revocar documentos de claim usa permiso `documents.publish`, confirmación, `If-Match`, idempotencia y auditoría; el portal limita la proyección al destinatario autenticado.
- Inbox/phone/import y acciones externas son propuestas locales sintéticas. Aprobación de una propuesta no manda mensaje, hace llamada, firma ni pago.
- Espejo financiero demo es de lectura; asociaciones y anotaciones persisten localmente, con la fuente sin mutar.

## Límites

- No existen conexiones reales con Gmail, Vonage, WhatsApp, Sheets, ClaimWizard, Airtable, Resend o DocuSign; el spike no posee credenciales ni datos de clientes.
- El almacenamiento local no equivale a un servicio de objetos con KMS, retención, replicación, backups/restores, URLs firmadas, clasificación legal o borrado certificado.
- El endpoint/worker de escaneo no se habilitará con documentos reales hasta operar un scanner con firmas oficiales verificadas, actualización controlada y runbook.
- El runtime Fastify/PostgreSQL solo acepta conexiones loopback y datos sintéticos. No es staging ni producción.

## Decisiones requeridas para arquitectura/producción

Seleccionar almacenamiento, región, retención/borrado, backups/restore, límites permitidos y operación del scanner con base en análisis legal, costo y threat model. Para cada proveedor externo definir scopes, consentimiento, uso permitido, sandbox, límites, outbox/idempotencia, auditoría, opt-out, rollback y kill switch. La aprobación Gate 1 no autoriza estas decisiones ni su ejecución.
