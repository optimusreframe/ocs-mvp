# OCS domain core (local development)

This package contains provider-independent claim and document domain rules. It has no HTTP server, authentication, database, file storage, external integrations, or production deployment configuration.

Callers must supply a **trusted server-side context** built only after authentication, current membership lookup, tenant resolution, and permission evaluation. Never construct `actor`, `agencyId`, `permissions`, or related records directly from browser request fields. The functions return proposed record snapshots and audit events; a future application service must persist both atomically, use transactions/outbox/idempotency, and re-check authorization at commit time.

The package is not imported by the Vite demo and must not be used to process real client records. Its tests use synthetic fixtures only.

Run tests from the repository root with `npm run test:domain`.
