# Architecture Decision Records

Estos ADRs separan las decisiones ejecutadas para el spike local de las decisiones que aún requieren revisión y aprobación para producción. **Ningún ADR de esta carpeta autoriza usar cuentas, servicios remotos, datos reales, gasto o despliegue.**

| ADR | Tema | Estado | Revisión requerida |
|---|---|---|---|
| [0001](./0001-local-runtime-and-production-boundary.md) | Runtime local y frontera de producción | Propuesto | Producto, ingeniería y operaciones |
| [0002](./0002-tenant-isolation.md) | Tenancy y aislamiento | Propuesto | Seguridad y arquitectura |
| [0003](./0003-identity-and-authorization.md) | Identidad, sesión y autorización | Abierto; decisión de producción pendiente | Seguridad y producto |
| [0004](./0004-documents-and-external-effects.md) | Documentos y efectos externos | Abierto; proveedores pendientes | Seguridad, operaciones y producto |

El gate de Fase 1 todavía requiere aprobación de alcance, roles, retención, jurisdicciones y modelo de entrega. Por tanto, Fase 2 no está cerrada aunque existan prototipos y ADRs propuestos.
