# ADR-0003: Identidad, sesión y autorización

- **Estado:** Abierto; no se elige proveedor ni mecanismo de producción.
- **Fecha:** 2026-10-23
- **Owners requeridos:** producto y seguridad.

## Contexto

El borrador API usa bearer opaco/JWT como placeholder. El spike usa `X-OCS-Demo-Actor` contra un conjunto fijo de actores sintéticos exclusivamente en runtime local.

## Decisión propuesta

- La demo actor header no saldrá del perfil local ni será aceptada en staging/producción.
- Las rutas protegidas deben consumir un `ActorContext` confiable creado por middleware de autenticación; body, query y headers del cliente nunca deciden rol, usuario o agency.
- Autorización por capacidad, tenant, vínculo al recurso y estado de membresía se evaluará en servidor en cada operación.
- No implementar login, MFA, cookies, sesiones, invitaciones o recuperación hasta que seguridad y producto elijan política de identidad y sesión.
- No almacenar contraseñas ni tokens en frontend/localStorage.

## Consecuencias

- El backend actual no se puede exponer a usuarios ni usarse con información de clientes.
- Las pruebas actuales demuestran rutas de denegación y permisos de actores predefinidos, no resistencia a suplantación de identidad.
- La integración de auth debe tener threat model, límites de intentos, revocación, CSRF/XSS, expiración, recuperación, MFA y soporte definidos.

## Gate de aprobación

Elegir identidad administrada o propia tras definir SaaS/instalación, SSO requerido, MFA, usuarios externos, recuperación, jurisdicción, costo y ownership. Hacer revisión de seguridad antes de crear cuentas/proveedores.
