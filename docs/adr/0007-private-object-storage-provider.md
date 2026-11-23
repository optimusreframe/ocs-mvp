# ADR-0007: Proveedor de almacenamiento privado de documentos

- **Estado:** selección aplazada; contrato proveedor-neutral en desarrollo.
- **Fecha:** 2026-11-02.
- **Decisor requerido:** producto/operaciones de la agencia; ingeniería prepara evidencia y adapter.
- **Aprobación de gasto/cuenta:** ninguna. No se crearon recursos ni se conectaron servicios.

## Contexto

OCS necesita almacenar documentos privados por tenant y ejecutar en el futuro cargas, lecturas, escaneo, recuperación, conciliación y retención. El adapter de archivos local sirve al spike pero no ofrece un CAS versionado cross-process. El efecto de retención necesita verificar la versión del objeto, condicionar el borrado en el proveedor, recuperar un receipt idempotente tras un resultado ambiguo y converger al cancelar. El runtime productivo permanece vacío.

El producto aún no define proveedor cloud corporativo, residencia/región legal, proyección de GB y operaciones, presupuesto, necesidad de recuperación soft-delete, ni dueño de la custodia KMS. No es correcto inferirlos de la cuenta de Google Sheets, la zona horaria local o los fixtures.

## Requisitos de aceptación del proveedor

1. Bucket/container privado y bloqueado contra acceso público; autorización de workload por identidad administrada, tenant-scoped y con permisos mínimos.
2. Lectura de metadata que devuelve un identificador inmutable de versión/generación y hash/tamaño comprobables.
3. Borrado condicional atómico contra esa versión/generación exacta; nunca un check-then-delete que pueda borrar un reemplazo.
4. Idempotency key y receipt durable consultable después de timeout, respuesta perdida, restart y cliente nuevo.
5. AbortSignal propagado al transporte real. Prueba end-to-end debe demostrar settlement en el límite y luego confirmar que los bytes siguen presentes o que existe receipt exacto. Abortar HTTP no equivale a cancelar una operación ya aceptada.
6. Semántica explícita de borrado lógico, versionado, soft-delete, object lock, retención legal, restauración y borrado físico final. `bytes_removed` no puede usarse como evidencia de erasure final sin esa garantía.
7. Región/residencia, cifrado y gestión/rotación de llaves, audit logging, límites de operación, SLA, backup/restore y runbook de incidente.
8. Modelo de costos con volumen, operaciones, versiones/soft-deleted, lectura/recuperación, egress, KMS y pruebas; debe aprobarse antes de crear bucket o habilitar purgas.

## Evidencia de candidatos (documentación pública)

| Candidato | Encaje técnico | Riesgos/condiciones que requieren prueba |
|---|---|---|
| Google Cloud Storage | API soporta `ifGenerationMatch` y borrado de una `generation` concreta. | Soft-delete conserva objetos recuperables por la ventana configurada (7–90 días según policy) y puede generar costos. No hay evidencia local de que el cliente Node/transporte seleccionado cumpla el límite de aborto. |
| Amazon S3 | Delete condicional por `If-Match`; bucket versionado puede eliminar una versión si se envía `VersionId`; AWS SDK JavaScript documenta señal de aborto cooperativa. | `If-Match` evalúa la versión actual; sin `VersionId`, versioning puede añadir delete marker. La señal del SDK no determina si un request remoto alcanzó commit. El permiso y policy deben permitir solo deletes condicionados. |

Las referencias exactas y los matices están en el Live Program T-32. Este cuadro no es recomendación de proveedor ni un análisis de costo completo.

## Decisión

No seleccionar todavía GCS, S3 ni otro proveedor. Mantener una interfaz de adapter, un arnés común de conformance y composición productiva desconectada. No añadir SDK, credenciales, configuración de bucket, lifecycle rule, worker entrypoint ni borrado físico hasta cumplir requisitos 1–8 y revisar la decisión.

## Consecuencias y trabajo siguiente

- La suite común actual puede usarse con un fixture desechable; hasta que exista una cuenta de prueba autorizada y un fixture real, solo el adapter sintético está certificado por esos tests.
- Producto/operaciones debe proporcionar región/residencia, cloud existente o preferido, presupuesto y decisión sobre cuánto tiempo mantener recuperables los objetos eliminados. Ingeniería entregará cotización por perfiles de uso y prueba técnica sin cargar datos reales.
- Luego: comparar al menos dos perfiles reales de volumen/costo; escoger candidate; añadir el SDK/adaptador y un fixture dedicado; probar CAS, receipts, reintento/crash, abort, versioning y soft-delete; obtener revisión independiente; recién entonces solicitar aprobación separada para cuenta/servicio y gastos.
- Mientras tanto, el filesystem local continúa solo para desarrollo local. El worker de eliminación permanece sin registrar y la purga deshabilitada.
