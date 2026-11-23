# ADR 0012 · Reconciliación local de numeración de migraciones

Estado: decisión técnica local de desarrollo, 2026-11-19. No autoriza aplicación de schemas, publicación o producción.

## Hechos

T2281 verificó373archivos API y observó que el guard de secuencia sólo admite118, mientras las fuentes contienen además el hueco457. Se inspeccionaron los183paquetes locales retenidos: ninguno contiene457. Las fuentes456 y458 son estables en los archivos retenidos donde aparecen;458–460 tienen identidad/checksum ya registrados. Hay460archivos y prefijo máximo460; cardinalidad y número de versión son conceptos distintos por duplicados históricos117/147 y huecos118/457.

La documentaciónT2266 añade458 después de un estado con457archivos pero prefijo máximo456. Es una inferencia consistente con asignar usando cardinalidad en vez de max(prefix)+1; no hay evidencia local de un archivo457 perdido ni de DDL de negocio faltante. No se afirma nada sobre sistemas externos no consultados.

## Decisión

Preservar cada nombre y byte de SQL registrado. Reconocer457 como asignación local no utilizada, junto con118histórico, en un guard de inventario de pruebas cerrado y auditado. El guard exige exactamente esos huecos, los dos grupos de duplicados históricos, hashes de los vecinos y el watermark460; rechaza cualquier hueco nuevo, relleno retroactivo, cambio de identidad/hash o eliminación del watermark. Publica el siguiente número a partir del máximo numérico, no del número de archivos. El hueco457 permanece físicamente: se reconcilia su significado, no se simula una migración.

Las aserciones administrativas comparan cardinalidades contra el inventario de entrada o manifiesto verificado que realmente se aplica, conservando igualdad exacta de nombres/checksums,0pending/0issues y restricciones de lectura/roles. No sustituir453 por otro literal que envejezca.

## Alternativas descartadas

- Renombrar458a457: desalinearía ledgers y paquetes ya registrados; requeriría reescribir historia.
- Insertar ahora un457vacío: modifica inventario/ledger y orden de aplicación sin una transformación de negocio justificada; aparentaría que la reserva tuvo contenido.
- Aceptar cualquier gap o tomar los gaps reales como resultado esperado: pierde la protección contra nuevos errores de asignación.
- Sólo cambiar expected a[118,457]: carece de pins, watermark y pruebas de mutación que impidan usar la excepción como escape.

## Validación y límites

Pruebas adversas de nuevo gap, append legítimo461, relleno de457, duplicado nuevo, renombre, checksum alterado y eliminación de460. Integraciones PostgreSQL de inspección read-only, schemas empaquetados y roles mantienen sus contratos. Los183paquetes y todo SQL previo deben quedar byteexactos. No hay nuevo DDL, backfill, restore o artefacto requerido por esta decisión de inventario; no se acredita producción ni se resuelven los34fallos de fixtures nativas deT2281.

## Resultado de validación local

23unidades/contratosPASS, native ledger10/schemaartifact1/rolepreflight7PASS. Pins actuales y archives verificados; SQL/runtime y183paquetes exactos. El guard de pruebas es metadato de desarrollo y no cambia la admisión ni permisos del migrator productivo. La próxima asignación numérica se prueba incluso cuando cardinalidad y prefijo máximo difieren; no se declara equivalente a una implementación de producción del allocator.
