# ADR-0004: Documentos y efectos externos

- **Estado:** Abierto; no hay storage ni proveedores conectados.
- **Fecha:** 2026-10-23
- **Owners requeridos:** producto, seguridad y operaciones.

## Decisión propuesta

- Guardar metadata de documentos en DB; binarios requieren storage privado separado y diseño aprobado.
- Metadata creada sin binario comienza `not_uploaded` / `metadata_only` / `internal`. No marcar como limpio ni publicar sin objeto, inspección de contenido, escaneo y autorización del destinatario.
- Mantener storage privado; publicación al portal y entrega de enlaces son operaciones distintas con versión, destinatario, autorización y auditoría.
- Email, SMS, llamadas, firma, pagos, notificaciones e IA no producirán efectos hasta contar con adapter, sandbox, secretos administrados, idempotencia, outbox, límites y gate explícito.
- Hojas de cálculo consultadas permanecen de solo lectura; conciliación/anotaciones viven en el modelo de OCS.

## Consecuencias

- El endpoint local de documentos registra metadata solamente; no admite bytes ni URLs.
- Transiciones que requieren documentos fallan cerradas cuando solo existe metadata.
- No hay conexión de proveedores, entrega de mensajes, firma ni pago en el spike.

## Gate de aprobación

Revisar clasificación/retención/borrado, región, escaneo, límites de tamaño/tipos, versionado, restore, proveedor y contrato de procesamiento; después probar publicación y revocación bajo actor y tenant.
