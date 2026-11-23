# ADR-0010 · recuperación de escrituras Portal sin payload persistido

Decisión técnica local T2013, sin cambio de decisiones humanas ni despliegue.

El SDK dispone de PATCH y schedule idempotentes, pero un intento en memoria no sobrevive reload. No se guardará body/response en storage. Calendar/Task/Client/shared grants ya tienen recibos mínimos y fences; Portal necesita ese protocolo antes de completar MW01–04.

Una tabla append-only portal_request_write_intents conserva agency/actor/kind/hashkey, padres originales Claim/Request, versión esperada, estado committed/cancelled y, sólo si committed, hashrequest y UUIDresultado. ForceRLS por agency+actor; app SELECT/INSERT, no UPDATE/DELETE. Sin cuerpo, nombres, contactos ni FK a recursos que puedan borrarse. El nonce gastado sobrevive expiry/purge/erasure sin conceder acceso al recurso.

Los writers sellan committed en su misma transacción y lock idempotente existente. Replay valida hash exacto (IfMatch/params/body), padres y autorización actuales. GETintent y POSTintent/cancel usan ese lock y claims.read+portal_requests.read/write; schedule además calendar.write. GET no escribe. Si ganó el writer, cancel devuelve committed; si no, establece fence y un audit vacío. Cancelled impide ejecución futura; no revierte ni prueba ausencia de efectos históricos.

Snapshots legacy sólo tienen UUID y no prueban padres/version originales. Lookup informa legacy sin promover ni cancelar. Sólo replay original con hash coincidente y autoridad actual puede sellar un recibo. Snapshot purgado no se reconstruye desde asociaciones/audit mutables. Unknown nunca significa no-commit.

T2013 RF01–06 entrega protocolo/SDK/restore. Formularios, journal y N de MW01–04 siguen abiertos para el siguiente paso; no se acepta la bandeja completa por esta base. El futuro marcador guardará referencias/key/digest, nunca payload. D15 no bloquea este trabajo local. Sin proveedor, conexión, infraestructura o gasto.

T2014 implementa journal de referencias mínimo y formularios/revisión/recovery/reconciliación; ver aceptación MW01–04. No cambia tabla/estados/autoridad backend ni decisiones humanas. UUID/hash privados, no anonimización; payload sólo en memoria. Denegaciones después de commit redactan sin inferir rollback. Validación actual en tasks/evidence/T2014/final-guards.json.
