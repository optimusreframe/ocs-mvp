# Decisiones técnicas aprobadas para producción

Esta referencia curada conserva las decisiones humanas aprobadas que necesitan los contratos y criterios locales. No sustituye el registro interno completo, su historial ni sus investigaciones de proveedores y precios. Su inclusión no autoriza cuentas, credenciales, gastos, servicios externos ni despliegues.

## Decisiones aprobadas

- **Topología por agencia:** entorno dedicado por agencia; el control plane compartido no almacena datos de claims.
- **Primer acceso al Portal:** la persona elige entre canales verificados disponibles.
- **Mortgage/D13:** `documents.write` por sí solo no permite registrar metadata ni recibir documentos `policy_source` cuando Mortgage está oculto. Se requiere Admin o visibilidad Mortgage.
- **Gate 1 (tres propuestas) fue aprobado.** No debe presentarse de nuevo como una solicitud abierta.

## Límites que continúan vigentes

D-14 a D-19 siguen requiriendo sus decisiones y evidencia correspondientes. Los ejemplos históricos de precios no son cotizaciones ni presupuesto. Los proveedores externos, cuentas, credenciales, gastos, despliegues y servicios siguen sin autorización en esta referencia. Una decisión aprobada de producto o seguridad no sustituye el gate de staging o producción.
