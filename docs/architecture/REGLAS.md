# Reglas de continuidad y seguridad

- Reconciliar antes de implementar; mantener siete grupos y 40 destinos.
- No reabrir las cuatro decisiones humanas aprobadas. D14–D19 y procedencia financiera siguen separados.
- Sólo datos sintéticos durante desarrollo/validación no autorizada para datos reales. Las referencias de Airtable/ClaimWizard son estructurales, no registros de clientes.
- Tenant/actor/membresía/capacidades vigentes; mínimo privilegio, RLS, transacciones, versiones, auditoría minimizada. UUID antes que nombres.
- Documentos privados por defecto; cuarentena/escaneo y publicación explícita; Mortgage no se habilita sólo por `documents.write` cuando está oculto.
- Solicitante/revisor independientes. Aprobar una importación aplica en esa transacción; otros tipos de aprobación tienen contratos distintos.
- Ningún efecto automático al abrir vista, cambiar idioma, recargar o recibir una respuesta incierta. Reintentos explícitos, misma intención validada; no borrar pendientes sin evidencia de cierre seguro.
- Retirar privados tras cambio de owner/rol/agencia, ocultación/dispose, timeout y respuestas tardías. Metadata de recovery no guarda CSV/nombres/motivos/credenciales.
- Contratos y pruebas locales no son evidencia de staging/producción. Auditar cada criterio antes del cierre y no repetir pruebas sin hipótesis nueva.
- No cuentas, proveedores, infraestructura, comunicaciones ni gasto sin autorización. Subir código a GitHub no habilita despliegues. Pages sigue manual y no se modifica en este checkpoint.
- Documentación pública de repositorio sólo por allowlist; nunca en `public/`, `dist/` ni bundles productivos. No secretos, `.env`, uploads, DBs, backups, logs o datos de clientes.
- Conservar pruebas/migraciones/scripts esenciales; no tratarlos como basura. Archivar historia fuera del árbol publicado y documentar el inventario.
- Diseño accesible: layout consistente, ES/EN, teclado/foco, 44px/14px cuando aplica, 320/768/1024/1440, carga/vacío/error/permisos, reduced motion y captura real.
- Cada cambio debe explicar qué cambió, por qué, qué se probó y qué no acredita. No “producción lista” con fixtures.
