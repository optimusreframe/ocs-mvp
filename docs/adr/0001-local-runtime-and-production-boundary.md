# ADR-0001: Runtime local y frontera de producción

- **Estado:** Propuesto para revisión; la configuración local es un hecho del spike, no una aprobación de arquitectura de producción.
- **Fecha:** 2026-10-23
- **Owners requeridos:** ingeniería, producto y operaciones.

## Contexto

La demo Vite publicada no tiene backend. El spike ejecuta Fastify y PostgreSQL localmente. El usuario pidió continuar el desarrollo local y no modificar GitHub Pages.

## Decisión propuesta

1. Mantener el frontend estático separado del runtime de API hasta que exista una integración revisada.
2. El backend de desarrollo debe bindearse solo a loopback, usar fixtures sintéticos y rechazar startup fuera de `OCS_RUNTIME=local-development`.
3. Usar Fastify + PostgreSQL en este spike para probar contrato, transacciones y RLS.
4. No elegir todavía cloud, región, dominio, proveedor de identidad, storage, proveedor de mensajería ni hosting de producción.
5. GitHub Pages seguirá siendo solo la demo estática; su actualización queda expresamente fuera del trabajo local actual.

## Alternativas

- Usar la demo pública como host del backend: rechazado porque es hosting estático y no es una frontera segura para secretos o datos reales.
- Seleccionar un cloud y un proveedor de identidad ahora: aplazado porque faltan modelo de entrega, jurisdicción, privacidad, costos y aprobación.

## Consecuencias

- El spike puede probar slices locales sin crear recursos ni acceder a cuentas externas.
- El código Fastify y el esquema no son todavía contrato de producción.
- Una futura decisión de hosting requerirá portabilidad, evaluación de costos, región y runbooks.

## Evidencia y condiciones de revisión

`server/index.js` rechaza runtime distinto a local, valida el host de DB y escucha en `127.0.0.1`; `server/docker-compose.yml` enlaza el puerto de DB a loopback. Antes de aprobar producción, registrar cloud/region, SLO, costo, despliegue, rollback, owners y tratamiento de datos.
