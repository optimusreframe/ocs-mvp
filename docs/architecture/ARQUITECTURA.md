# Arquitectura y conexión entre componentes

## Flujo de una interacción

```mermaid
flowchart LR
  H[index.html] --> B[src/bootstrap.js]
  B --> V[Shell, vistas y controladores]
  V --> S[SDK autenticado ES modules]
  S --> A[Fastify API]
  A --> P[Actor, membresía, permisos y versión]
  P --> D[Dominio y transacción]
  D --> DB[(PostgreSQL de agencia)]
  D --> Q[Auditoría, ledger y outbox]
  Q --> W[Workers de mínimo privilegio]
  W --> O[Storage privado / adaptadores aprobados]
  C[Control plane separado] --> R[Identidad de recursos y leases]
  R --> A
```

La demo tiene estado local/sintético y no representa esa cadena completa. Identificar los consumidores Staff reales por sus SDK/controladores y pruebas; no abrir conexiones de demo para simular producción.

## Entornos y aislamiento

Entorno dedicado por agencia; control plane distinto para registro de entornos, autoridad de operatoría y recursos. No guardar claims de varias agencias en un registro global de soporte. PostgreSQL aplica tenant/actor/capacidades/RLS y locks transaccionales; la aplicación no confía en IDs de agencia/actor arbitrarios recibidos en bodies.

Hay 478 migraciones en `server/db/migrations` y 10 en `server/control-plane/migrations`. Son historia revisada del esquema, **no archivos viejos prescindibles**. No borrar o renumerar para “limpiar” GitHub. Existen ADRs de allocation gaps y roles. `packages/ocs-domain/src/persistence-inventory.js`, `retention-policy.js` y las pruebas documentan clases de datos/retención.

## Dominios

Agency/membership/principal/capabilities → cliente/policyholder → property/policy/carrier → claim/workflow → task/checklist/event → document/version/quarantine/publication → approval → portal/share. Importación guarda staging y lineage separados de negocio. Finanzas distingue fuente/versión/frescura y anotación operativa; IA y billing no alteran esas fuentes por su cuenta.

Las relaciones se resuelven por UUID, no por nombre. `If-Match`/versiones previenen sobrescrituras. Los nonce/idempotency ledgers evitan efectos repetidos según cada contrato; un replay puede devolver estado actual y no una foto histórica. Owner/auth/tenant/rol se revalidan también tras await; resultados tardíos no deben restaurar datos retirados.

## Documentos y proveedores

Archivo→cuarentena→escaneo→clasificación/permisos→publicación explícita→descarga autorizada. Storage privado y workers separados; no publicar carpetas de clientes ni URLs firmadas en Git. `pdf-lib` genera vistas/documentos, no firmas legales por sí mismo.

Los adaptadores externos dependen de scopes, consentimiento, custodia de secretos y límites aprobados. Google Drive es una integración futura; no hay conexión activa acreditada. Google Sheets financiero es readonly y su fuente debe ratificarse. Nunca exponer API keys/OAuth refresh tokens al frontend.

## Desarrollo local

`npm ci` y `npm run dev` ejecutan la demo Vite. Para API local: PostgreSQL loopback con `npm run db:up`, migración/seed sintéticos y el launcher QA (`npm run dev:api`). `npm run dev:demo-api` + `npm run dev:demo` son otro recorrido demo/API local según sus variables QA; comprobar el proxy de `vite.config.js` y `OCS_LOCAL_API_TARGET` antes de usarlos. No cambiar el destino de una DB existente para hacer pasar una prueba.

`npm run test:api` crea infraestructura PostgreSQL desechable; no usa bases de clientes. El helper Native usa `playwright-core` declarado y un navegador local seleccionado por `OCS_CHROME_EXECUTABLE` o rutas estándar; falta verificar todos los recorridos en Linux/Windows. `verify:local` es más amplio y costoso que domain/UI/build: registrar qué comandos se ejecutaron realmente.

La composición productiva vive en `server/production-*` y workers relacionados. El rechazo con recursos vacíos es una protección correcta, **no un servidor productivo funcionando**. Packaging local tampoco despliega.

## Deuda estructural visible

`src/full-demo.js`, `server/app.js` y la suite `server/test/api.test.js` son grandes. Modularizar por contratos y dominios conservando comportamiento; mejorar separación demo/Staff y portabilidad del harness. El checkpoint no justifica sustituirlos ciegamente por Next.js/React ni reducir los 40 destinos a las pantallas ya terminadas.
