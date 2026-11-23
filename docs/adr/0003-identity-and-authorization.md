# ADR-0003: Identidad, sesión y autorización

- **Estado:** baseline de producto aprobado en Gate 1 (2026-10-25); arquitectura de identidad para producción pendiente.
- **Fecha de actualización:** 2026-10-25.
- **Aprobación:** usuario del proyecto aprobó el baseline resumido; su cargo formal no se indicó. No se seleccionó proveedor.
- **Revisores de producción:** producto y seguridad.

## Baseline aprobado

- La autorización se deriva en el servidor de una identidad verificada, membresía activa, tenant y capacidades. Ningún body, query o header controlado por el navegador decide usuario, rol, agencia o alcance.
- Los perfiles de cliente se protegen por rol, vínculo al claim y campos sensibles. Mortgage y documentos internos requieren reglas explícitas de visibilidad.
- Portal de cliente contempla dos opciones: claim number + ZIP code, o email/teléfono + ZIP code + apellido. Las respuestas deben evitar enumeración; las acciones sensibles requieren verificación reforzada.
- La autenticación de personal y clientes debe usar sesiones revocables y no guardar contraseñas ni tokens en `localStorage`.

## Evidencia actual del spike local

- `server/auth/` implementa transacciones locales de login OIDC y sesiones de staff/portal; pruebas usan identidades/tokens sintéticos y adaptadores de test. Esto no conecta un IdP real.
- `X-OCS-Demo-Actor` solo resuelve actores prefijados bajo `OCS_RUNTIME=local-development`; `server/index.js` rechaza runtime compartido/producción. No exponer la API actual.
- Capacidades, tenant, alcance de claim/cliente, restricciones de contacto/mortgage y políticas de membresía se validan en el servidor, con pruebas API sobre DB scratch de loopback. La configuración exacta aún no es un contrato de producción ratificado.

## Consecuencias y límites

- El spike no puede autenticar agencias ni clientes reales: faltan IdP seleccionado/configurado, verificación de issuer/JWKS real, MFA/step-up, invitaciones, recuperación, política de sesión, limits de abuso distribuidos y operación de soporte.
- El login de portal con credenciales sintéticas sirve para probar el flujo; no demuestra identidad real ni autoriza mostrar datos productivos.
- Ninguna prueba local autoriza cuentas, tratamiento de PII, despliegue o publicación.

## Decisiones requeridas para arquitectura/producción

Elegir IdP y protocolo tras definir modelo de entrega, jurisdicción, propiedad de cuentas, SSO/MFA, recuperación, soporte y costo. Diseñar límites distribuidos, expiración/revocación, CSRF/XSS, monitoreo y recuperación. Revisión independiente de seguridad antes de crear cuentas o permitir datos reales.
