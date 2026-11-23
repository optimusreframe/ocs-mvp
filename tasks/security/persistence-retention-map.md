# Mapa local de tablas y retención OCS

Fecha de cotejo: 1 nov 2026. Fuente: todas las migraciones SQL numeradas del checkout hasta 246 (87 nombres de tabla distintos en `CREATE TABLE`), taxonomía de `packages/ocs-domain/src/retention-policy.js` y `retentionPreviewSources` de `server/app.js`. Este archivo es material interno local y permanece excluido de Git/publicación.

## Contrato vigente

- La taxonomía enumera datos revisables; no asigna periodos predeterminados.
- El helper de elegibilidad exige `retentionStartedAt` (timestamp de lifecycle aprobado) y rechaza con motivo explícito toda clase no draftable; no infiere antigüedad desde `createdAt`.
- Las vistas previas solo cuentan filas bajo `agency_id`; siempre devuelven `deletionEnabled:false`. No hay worker que borre conforme a estas propuestas.
- Los snapshots de idempotencia expiran por su TTL operativo de 24 horas y un worker acotado borra solo filas con `expires_at<=now()`; ese mantenimiento preexistente es independiente de los drafts de política. Los dry-runs de automation y audit events son append-only; no conservan el payload del evento ni el contenido de la propuesta, y la fuente `audit_event` toma su tiempo de `occurred_at`.
- En la revisión anterior se endurecieron documentos archivados, sus bytes cuando existe `storage_key` y provenance ligada a un documento archivado. Los artefactos `claim_export` no entran al preview genérico: su expiración se ejecuta por un worker dedicado con ventana de recuperación/reintento; al limpiar bytes y metadata, conserva el job como historial.
- Para documentos y bytes archivados, el periodo se cuenta desde `updated_at` (transición/última actualización terminal), no desde `created_at`; un archivo viejo archivado recientemente no debe quedar elegible de inmediato. La procedencia vinculada toma el `updated_at` del documento padre archivado, no la fecha de creación inmutable del vínculo.
- `finance_annotation` e `import_staging` carecen de estado terminal seguro; `import_source_map` requiere revisar dependencias de linaje. Las tres clases se bloquean como propuestas y no tienen preview de agencia.
- Los previews terminales usan la condición de estado indicada en la tabla siguiente. Cuando `where` es vacío, se cuentan todos los registros de esa clase al superar `created_at`/`updated_at`. Las tablas de credenciales del Portal siguen siendo ilegibles para `ocs_app`: su preview ejecuta agregados `SECURITY DEFINER`, tenant-scoped por `app_current_agency()`, y devuelve solo conteos.
- Esas propuestas no son autorización legal ni especificación suficiente para un futuro purge: faltan revisión de retención legal, holds, restauración, cascadas y prueba de integridad referencial.

La taxonomía vigente contiene 62 clases: 15 con fuente de preview tenant-scoped y 47 fuera del preview automático. `claim_relationship_history` se clasifica como `relationship_history`; los historiales `agency_ai_policy_history`, `agency_email_attachment_policy_history`, `agency_portal_welcome_template_history`, `agency_access_policy_history`, `agency_role_capability_history`, `agency_support_access_policy_history`, `agency_adjuster_license_history` y `agency_membership_history` se clasifican como `configuration_history`. Estas clases usan `lineage_requires_manual_review`, no son draftables ni purgables. `claim_export` queda fuera del preview (`no_safe_terminal_state`): el worker dedicado evalúa `expires_at`, fija `expired`, remueve primero los bytes y luego la metadata del artefacto con una ventana de recuperación de al menos 24 horas; el registro `claim_export_job` se conserva y ya no expone el ID si el artefacto expiró. No inferimos edad desde `created_at` ni mezclamos la vida del artefacto con el historial del job. `mitigation_share_record` queda fuera porque shares revocados y expirados pueden reactivarse mediante la API; no se debe dar una apariencia de estado terminal. `approval_record` cuenta solo `rejected` y `cancelled`: `approved` puede continuar con una acción explícita de apply según el tipo de propuesta. `claim_note` queda fuera porque una nota `archived` puede volver a `active`; `task_checklist_record` porque un ítem archivado puede volver a `active` mientras la tarea siga abierta; `claim_record` porque `closed` puede volver a `open`; `client_record` porque un cliente eliminado se puede restaurar; `policyholder_record` porque un policyholder eliminado/archivado se puede restaurar; `property_record`, `policy_record` y `mortgage_record` porque los estados archived se pueden reactivar; `task_record` porque tareas `done` o `cancelled` pueden cambiar a otros estados; `support_ticket` porque su API acepta cambios de estado sin una máquina terminal; y `calendar_event` porque eventos completados/cancelados pueden cambiarse de vuelta a `scheduled`.

## Fuentes de preview tenant-scoped

| Tabla fuente | Clase | Fecha de antigüedad | Filtro de elegibilidad adicional |
|---|---|---|---|
| `idempotency_records` | `idempotency_snapshot` | `created_at` | `'expires_at<=clock_timestamp()'` |
| `claim_export_jobs` | `claim_export_job` | `updated_at` | `"status IN ('ready','failed','cancelled')"` |
| `policy_extraction_jobs` | `policy_extraction_job` | `updated_at` | `"status IN ('succeeded','failed','cancelled') AND NOT EXISTS a same-agency AI usage reservation with status='reserved'"` |
| `policy_extraction_drafts` | `policy_extraction_draft` | `updated_at` | `"status IN ('rejected','applied')"` |
| `documents` | `document_metadata` | `updated_at` | `"status='archived'"` |
| `documents` | `document_blob` | `updated_at` | `"status='archived' AND storage_key IS NOT NULL"` |
| `document_template_artifact_sources` JOIN `documents AS parent` | `document_template_provenance` | `parent.updated_at` | `"parent.status='archived'"` |
| `approval_requests` | `approval_record` | `updated_at` | `"status IN ('rejected','cancelled')"` |
| `portal_requests` | `portal_request` | `updated_at` | `"status='closed'"` |
| `agency_automation_preview_runs` | `automation_preview_run` | `created_at` | `''` |
| `custom_field_backfills` | `custom_field_backfill` | `updated_at` | `"status IN ('applied','rejected','cancelled')"` |
| `mitigation_requests` | `mitigation_request` | `updated_at` | `"status='closed'"` |
| `audit_events` | `audit_event` | `occurred_at` | `''` |
| `policyholder_portal_sessions` | `portal_session` | agregado seguro: `revoked_at` si ocurre antes de `expires_at`; si no, `expires_at` | `'revoked_at IS NOT NULL OR expires_at<=clock_timestamp()'`; helper `app_count_portal_session_retention(cutoff)` |
| `policyholder_portal_stepup_challenges` | `stepup_challenge` | agregado seguro: `consumed_at` si ocurre antes de `expires_at`; si no, `expires_at` | `'consumed_at IS NOT NULL OR expires_at<=clock_timestamp()'`; helper `app_count_portal_stepup_retention(cutoff)` |

## Clases excluidas de propuestas de agencia

Estas clases existen en la taxonomía y en el `CHECK` de PostgreSQL, pero están excluidas de `RETENTION_POLICY_DRAFTABLE_CLASSES`; la API rechaza su creación como propuesta tenant. Algunas son globales y otras sí tienen alcance de agencia, pero aún carecen de una condición de elegibilidad segura.

| Tabla(s) | Clase | Motivo |
|---|---|---|
| `agencies` | `agency_record` | Raíz tenant; no debe poder autoeliminarse ni administrarse mediante su propia política de agencia. |
| `auth_principals` | `auth_principal` | Registro global de principales de identidad. |
| `auth_identity_bindings` | `auth_identity_binding` | Mapeo OIDC global, restringido al servicio de autenticación. |
| `auth_sessions` | `auth_session` | Sesiones globales de autenticación; ciclo de revocación propio. |
| `claim_export_worker_identities`, `policy_extraction_worker_identities` | `worker_identity` | Identidad de procesos privilegiados; no se gobierna desde una agencia. |
| `platform_operators` | `platform_operator` | Operadores globales con permisos de plataforma. |
| `platform_operator_events` | `platform_operator_event` | Historial inmutable de cambios de operadores. |
| `support_access_grants` | `support_access_grant` | Autorizaciones de acceso de soporte, sujetas a gobierno global. |
| `support_access_grant_events` | `support_access_grant_event` | Historial inmutable de soporte privilegiado. |
| `support_access_grant_idempotency` | `support_access_grant_idempotency` | Claves globales de reintento, sin agency scope. |
| `auth_login_transactions` | `oidc_login_transaction` | Estado OIDC efímero global, purga acotada por expiración propia. |
| `ocs_rate_limit_windows` | `rate_limit_window` | Ventanas operativas globales, sin policy tenant. |
| `auth_sessions` (staff) | `staff_session` | La clase no está habilitada para propuestas de agencia. |
| `finance_reconciliation_annotations` | `finance_annotation` | No existe estado terminal seguro; las anotaciones actuales y su historial no se pueden contar como candidatas. |
| `claim_notes` | `claim_note` | Las notas archivadas pueden restaurarse a `active`; no es un estado terminal seguro para retención genérica. |
| `task_checklist_items` | `task_checklist_record` | Los ítems archivados pueden volver a `active` mientras la tarea no esté terminal; no hay estado final propio e irreversible. |
| `agency_support_tickets` | `support_ticket` | La API de edición permite cambiar cualquier estado, incluidos `resolved` y `closed`; falta una máquina de estados que cierre el ciclo de vida. |
| `calendar_events` | `calendar_event` | La edición permite devolver eventos `completed` a `scheduled` y reprogramar eventos cancelados no vinculados a una cita Portal. |
| `claims` | `claim_record` | Los claims `closed` pueden reabrirse mediante una transición autorizada con capability y motivo; no existe un lifecycle terminal irreversible seguro. |
| `clients` | `client_record` | La API permite restaurar registros `deleted` a `active`; el borrado es recuperable. |
| `policyholders` | `policyholder_record` | La API permite restaurar registros `archived` o `deleted` a `active`. |
| `properties` | `property_record` | La API permite restaurar propiedades archivadas a `active`; el borrado es soft-delete. |
| `policies` | `policy_record` | La API permite restaurar pólizas archivadas a `active`; el borrado es soft-delete. |
| `property_mortgages` | `mortgage_record` | La API permite restaurar mortgages archivadas a `active`, sujeto al estado activo de la propiedad. |
| `tasks` | `task_record` | La API admite transiciones desde `done` y `cancelled` a estados no terminales. |
| `policyholder_portal_identities` | `portal_identity_binding` | No hay transición de revocación en API/migraciones; `ocs_app` solo tiene `SELECT`, por lo que el preview `status=revoked` no tenía un lifecycle operativo. |
| `mitigation_partner_identities` | `mitigation_identity_binding` | No hay transición de revocación en API/migraciones; `ocs_app` solo tiene `SELECT`, por lo que el preview `status=revoked` no tenía un lifecycle operativo. |
| `claim_mitigation_partners` | `mitigation_share_record` | La API reactiva tanto shares `revoked` como naturalmente `expired`; no existe un estado terminal irreversible seguro. |
| `import_batches` | `import_staging` | Solo contempla `draft/pending`, estados activos de propuesta; excluirlos evita clasificar imports pendientes como cleanup. Hace falta diseñar una transición terminal/archivo explícita. |
| `import_source_records` | `import_source_map` | El linaje requiere revisión manual para evitar perder trazabilidad y referencias de reversión. |

## Tablas clasificadas fuera del preview automático

| Tablas | Tratamiento actual | Razón para no usar preview/purge de agencia |
|---|---|---|
| `agency_access_policies`, `agency_ai_policies`, `agency_automation_rules`, `agency_custom_fields`, `agency_document_template_drafts`, `agency_email_attachment_policies`, `agency_portal_welcome_templates`, `agency_role_capabilities`, `agency_support_access_policies`, `agency_workflow_drafts` | Configuración tenant vigente/versionada | Se conserva como configuración operativa; drafts y versiones requieren lifecycle explícito, no una fecha genérica de retención. |
| `claim_workflows` | Versiones de workflow referenciadas por claims | La FK y el pin de versión forman parte de la integridad histórica del claim. |
| `memberships` | Relaciones de identidad con historial operativo | Los actores quedan referenciados por claims, tareas, audit y ownership; el API no elimina membresías como operación normal. |
| `claim_policyholders` | Asociación activa; cambios quedan registrados en `claim_relationship_history` | No tiene estado terminal; su retiro debe seguir el lifecycle de ambos extremos y el portal. Historial fuera de preview/purge automático. |
| `email_claim_matches`, `phone_claim_matches` | Asociaciones con claves sintéticas de fuente; sin cuerpos ni adjuntos; cambios quedan en `claim_relationship_history` | No hay estado terminal independiente ni política de purge; restauración es manual, confirmada y rechaza otra asociación vigente. |
| `mitigation_partners` | Configuración de partner | La relación partner/agencia se usa por shares y requests; solo los shares revocados tienen preview. |
| `finance_source_rows` | Espejo de consulta de fuente financiera | Solo lectura para `ocs_app`; no se gobierna ni modifica desde la política de OCS. |
| `agency_retention_policy_drafts` | Registro de propuestas de gobernanza | Se conserva como evidencia de las propias decisiones; no se autoaplica ni se autolimpia. |
| `adjuster_licenses` | Licencias de agencia; revocación terminal e historial operacional | No se propone retención automática hasta acordar obligaciones regulatorias, holds y plazo de conservación. |
| `claim_relationship_history` | Historial append-only de enlaces claim-policyholder y asociaciones sintéticas de email/teléfono | Se conserva para recuperación y linaje; excluida de preview y purge genérico (`lineage_requires_manual_review`) hasta acordar plazo, holds y restauración integral. |
| `agency_ai_policy_history`, `agency_email_attachment_policy_history`, `agency_portal_welcome_template_history`, `agency_access_policy_history`, `agency_role_capability_history`, `agency_support_access_policy_history` | Snapshots append-only tenant-scoped de IA, adjuntos, Welcome, scopes, capacidades y política de acceso temporal de soporte | Se conserva para auditoría y restauración explícita; excluida de preview/purge genérico (`lineage_requires_manual_review`) hasta acordar plazo y holds. El rol web solo tiene lectura; triggers impiden cambios y borrados directos y exigen versión nueva. El hard-delete de agencia en cascada elimina su propio historial. |
| `agency_adjuster_license_history` | Versiones append-only de región, vigencia y estado de licencias regionales | Se conserva para auditoría y restauración confirmada de versiones no revocadas; excluida de preview/purge genérico (`lineage_requires_manual_review`). RLS tenant-scoped, sin números ni archivos de licencia, con validación de membresía activa, solapamiento y estado revocado terminal. |
| `agency_membership_history` | Versiones append-only de etiqueta, rol, estado y actor/fecha de cambios de membresía | Historial tenant-scoped con RLS forzada, lectura de metadatos solo Admin y etiquetas históricas ocultas en respuestas. Restauración confirmada con `If-Match` crea versión nueva y solo cambia etiqueta; membresías revocadas siguen terminales. Retención manual-review; el hard-delete de membresía elimina su historial en cascada. |

## Lifecycle comprobado en rutas y escritura

Esta matriz corrige la diferencia entre “tiene contador de versión” y “conserva versiones históricas”. Revisé las escrituras y eventos de auditoría de las relaciones y configuraciones que no tienen preview automático.

| Grupo/tablas | Comportamiento actual comprobado | Evidencia histórica disponible | Hueco que impide declarar lifecycle/restauración completo |
|---|---|---|---|
| `memberships` | El Admin actualiza rol/estado/etiqueta en la fila existente con control de versión; el API no elimina la membresía como operación normal. | `agency_membership_history` guarda snapshots append-only por tenant, membresía y versión. El Admin ve fecha, rol/estado y presencia de etiqueta, sin texto histórico. Restaurar etiqueta requiere confirmación, `If-Match` e idempotencia y conserva rol/estado actuales; revocada no se restaura. | No existe restauración de rol/estado ni flujo de borrado operativo; los cambios de privilegio requieren un gate independiente. Historial fuera de retención automática. |
| `adjuster_licenses` | Admin consulta, crea y edita licencias bajo membresía adjuster; ETag evita escrituras obsoletas, idempotencia protege altas y rangos activos superpuestos se rechazan por región. `revoked` es terminal; reemplazo requiere alta separada. | Historial append-only tenant-scoped por versión; API paginada y restauración confirmada como nueva versión para estados no revocados, revalidando membresía activa y rangos. Auditoría de create/update/revoke/restore mantiene solo membership, región, fechas y estado. No se almacena número ni archivo. | Sin borrado físico. Sin preview de retención: confirmar reglas regulatorias, renovación y legal hold antes de añadirlo. |
| `claim_policyholders` | Claim create/import/extraction inserta enlaces; editar claim elimina enlaces fuera de la nueva lista y agrega los nuevos. La migración 179 captura enlace/desenlace en `claim_relationship_history`; Admin/roles con `claims.write` pueden solicitar una restauración explícita desde el expediente. | El historial append-only conserva el policyholder sintético, claim anterior/siguiente, actor y momento; API de lectura minimizada, tenant-scoped y limitada al claim; restauración usa `If-Match`, vuelve a validar que policyholder siga activo y audita el cambio. | No hay lifecycle terminal propio ni política de purge. El historial queda en revisión manual; no se valida aún en navegador desktop/móvil ni hay una política legal de retención aprobada. |
| `email_claim_matches`, `phone_claim_matches` | La asociación, clear y reasignación cambian `claim_id`/versión en la fila source-keyed; el modelo no guarda cuerpos ni adjuntos. Migración 179 conserva las transiciones con claves `email-demo-*`/`phone-demo-*`; el expediente permite restaurar una asociación con permiso, confirmación y `If-Match`. | Los eventos de auditoría siguen guardando solo presencia; la tabla separada append-only conserva la clave demo y claim anterior/siguiente, pero la API revela al operador únicamente el evento ligado al claim autorizado. | No hay estado terminal propio; la restauración rechaza una fuente ya asociada a otro claim. Historial y asociaciones siguen fuera del preview/purge automático y requieren política legal/holds. |
| `mitigation_partners` y `claim_mitigation_partners` | El directorio soporta partners usados por shares/requests; el share puede revocarse, expirar o reactivarse. | La API permite volver a `active` con una nueva expiración; las auditorías conservan los eventos de revocación/activación. | Conservar el directorio mientras haya shares/requests; `mitigation_share_record` no entra en preview genérico mientras la relación pueda reactivarse. |
| `agency_access_policies`, `agency_role_capabilities` | La configuración actual por rol se actualiza con `version` y ETag; cada escritura sustituye el valor vigente. | Access policy conserva snapshots completos append-only por versión, lectura paginada y restauración Admin confirmada como versión nueva con `If-Match`; auditoría registra rol y scopes cambiados. Role capabilities conserva el snapshot completo por versión; el Admin puede consultarlo con cursor de tenant/rol y restaurarlo como versión nueva con `If-Match`; la auditoría solo registra capacidades agregadas/quitadas. | Access policy entra en `configuration_history` y requiere revisión manual, sin purge genérico. Completar historial de role capabilities antes de considerar su lifecycle. |
| `agency_ai_policies`, `agency_email_attachment_policies`, `agency_portal_welcome_templates` | Ajustes vigentes se actualizan en la misma fila y aumentan `version`. | Historiales inmutables tenant-scoped de AI, allowlist de adjuntos y plantilla Welcome; lectura paginada y restauración confirmada como versión nueva con `If-Match`. AI mantiene ejecución externa desactivada, el email no lee/manda mensajes o adjuntos y Welcome solo restaura el borrador sin enviar. | `configuration_history` requiere revisión manual y no admite purge genérico. |
| `agency_automation_rules`, `agency_custom_fields`, `agency_document_template_drafts` | Las entidades tenant se editan en el mismo registro; versión y estado actual avanzan y archivado conserva solo la última versión. | Auditoría conserva metadatos (`changedFields`, tamaños, conteos), no las definiciones/contenido completos. El backfill borra sus `items` tras decidir. | La revisión histórica y rollback no están disponibles para estos drafts; no declarar que `version` implica snapshots. |
| `agency_workflow_drafts` / `claim_workflows` | El draft se edita in-place; al publicar se copia a una fila versionada e inmutable de `claim_workflows`. | Las versiones publicadas son snapshots; los claims mantienen FK a su versión y rollback publica una nueva versión. | El historial está disponible solo desde publicación; cambios de draft y su restauración no tienen historial. La retención de `claim_workflows` sigue bloqueada por referencias. |
| `agency_support_access_policies` | Política vigente administra grants de soporte persistidos en tablas de control específicas. | Grant/eventos se gobiernan globalmente; las tablas no se exponen como clases de retención tenant. | Mantener fuera del lifecycle tenant; revisar con el gate de operaciones de plataforma y accesos privilegiados. |

## Alcance no certificado

El inventario de tabla no certifica que todo dato de negocio tenga una política legal aprobada ni que un borrado futuro sea seguro. No habilita purge, borrado de cuentas, conectores ni acceso a servicios externos. El siguiente gate es completar clasificación/retención de relaciones y configuraciones, después diseñar purge/restore con bloqueo de referencias y aprobación jurídica.

## Revalidación de lifecycle · 2026-11-01

Cruce source-level de previews terminales frente a las rutas de transición: portal requests, claim notes, mitigation requests, calendar events, support tickets, clientes, policyholders, propiedades, pólizas, claims, tasks, checklist items y mortgages usan `updated_at` al editar/cambiar estado en las rutas revisadas. Revisión posterior encontró que `claim_mitigation_partners` también vuelve a `active` desde `revoked` o `expired`; se quitó del preview y del allowlist de drafts. Esta pasada no es exhaustiva sobre todos los escritores ni establece plazos legales, holds o autorización de purga. Los registros de identity binding permanecen explícitamente no draftables por no tener revocación segura.

## Revalidación suplementaria de documentos y extracción · 2026-11-01

La revisión de rutas y pruebas confirma que los drafts de extracción no autoaplican datos: el cambio de perfil requiere revisión humana independiente, fuente interna/limpia con hash vigente, ETags de entidad y operación transaccional; claim/document scope se vuelve a bloquear en lectura, edición, revisión y replay. Los snapshots de idempotencia guardan IDs mínimos y el handler reautoriza la proyección actual. Pruebas focales relacionadas pasaron; los conectores de IA siguen desactivados y los registries de workers productivos vacíos. No hay autorización para purge ni conclusión legal de retención.

## Revalidación suplementaria de claim exports · 2026-11-01

Exports mantienen una referencia temporal a artifact privado, scope actor/tenant/claim y autorizaciones actuales. El replay guarda ID mínimo y vuelve a leer; revocar claims.read impide descarga/replay, y las lecturas privadas se serializan con revocación. CSV tiene marca de demo, campos limitados y neutralización de fórmulas; purge elimina bytes y metadatos solo tras vencimiento con reintentos recuperables. La evidencia es de fixtures locales/emulados, sin storage/worker productivo ni política legal aprobada.

## Revalidación suplementaria de portal delivery · 2026-11-01

`portal_delivery_outbox` almacena intenciones; el modo de captura local solo conserva ID/contexto y estado simulado, nunca dirección o cuerpo. El rol web carece de lectura y transiciones; no existe worker sender registrado. Login de portal en runtime no local falla cerrado hasta una entrega verificada. Esta clase no es draftable para purga genérica mientras no exista lifecycle y política legal aprobada.

## Revalidación suplementaria de auditoría y diagnósticos · 2026-11-01

Las shapes de auditoría revisadas excluyen valores PII/documentales y restringen los campos mediante allowlist; los reportes operativos inspeccionados excluyen mensaje/stack y usan códigos de error permitidos, estados y contadores. Suite focal combinada 34/34. Un inventario por búsqueda no certifica todos los sinks ni la configuración de logging del deployment.

## Revalidación suplementaria de backup y recuperación · 2026-11-01

La rehearsal desechable cifró/restauró PostgreSQL y 3 objetos privados sintéticos, comparó fingerprints/contenido/modos y comprobó restored RLS, roles y filas soft-deleted: 227 migraciones, 84 tablas, 312 filas sintéticas y 66 tablas con RLS forzada. El worker de retención solo avanza tras expiry y recibo de borrado exacto por versión/hash; el catálogo mantiene `deletion_pending` durante fallos ambiguos. No constituye política legal de conservación ni prueba de KMS/object store/backup productivos. Los registries de producción permanecen vacíos.

## Revalidación suplementaria de lease de claim export · 2026-11-01

La función SQL de lectura revalida el vencimiento del lease en su proyección final, una vez adquiridos los locks de membresía y autorización. La regresión de integración deja vencer un lease durante el lock de membresía y confirma que al reanudarse no se proyectan claims. Suite API completa **657/0/1 skip opcional** en PostgreSQL efímera. Esta evidencia protege el source read frente a leases expirados; no inicia exportación productiva ni cambia retención legal, recovery o autorización de purga.
