# ADR 0013 · Bases dedicadas para escenarios nativos de worker

Estado: decisión técnica local, 2026-11-19; sin autorización productiva.

El primer recorrido conjuntoT2283pasa el bootstrap y encuentra22FAIL: otros jobs válidos alteran contadores/cursor de pruebas que asumen dos objetos propios, y una revocación de identidad persiste al archivo siguiente. No hay evidencia de redispatch del mismo intento; se procesan otras cargas válidas. Los adapters sintéticos por escenario no representan un proveedor global persistente común a todos los archivos.

Se mantienen los asserts, guards y presupuestos del worker. Ocho archivos que declaran una agencia inmutable y escenarios cerrados reciben una copia individual de la fixture prístina de la suite, creada antes de ejecutar ningún test. Dentro del archivo se conserva toda persistencia/caída/reconstrucción. La suite sigue seleccionando todos los archivos y ejecutándolos serialmente; no usa otra DBdel proyecto ni proveedores. El padre owns template/copias bajo nombres derivados de la invocación, validados y reservados como conjunto explícito, las limpia en finally y registra creación/limpieza.

Alternativas rechazadas: relajar métricas globales a rangos, filtrar silenciosamente el scheduler SQL al job de la prueba, cancelar consumed jobs, borrar journals o desactivar triggers, reactivar worker desde bootstrap. Tampoco se aumenta maxBatches/TTL para ocultar cargas adicionales. La revocación adversarial conserva su aserción y después restaura exactamente el estado de fixture que mutó.

La copia dedicada no acredita convivencia entre proveedores sintéticos incompatibles de archivos distintos. Los escenarios de scheduler con múltiples jobs, la matriz de autoridad y los tests dentro de cada archivo conservan su alcance. La comprobación completa posterior debe declarar este modelo de aislamiento; no se hereda verde del recorrido compartido fallido. No cambian runtime/API/SQL/roles/RLS ni topología productiva aprobada.

## Evidencia final T2283

26unidades PASS. Nueve archivos46PASS0FAIL con ocho copias individuales y template(9limpiadas,0remanentes). Después, HTTP→bootstrap→candidate648tests/646PASS0FAIL2SKIP demuestra que la copia se tomó antes de mutaciones HTTP; bootstrap final usa agencia propia y valida cinco casos sin escribir marcador global. Una copia+template(2) limpiadas. La primera corrida46 se realizó antes de simplificar el primer setup del nuevo test de bootstrap; los ocho archivos nativos no cambiaron, y los cinco casos del bootstrap actual se revalidaron en648. No se afirma una completa actual.

Todos los asserts/TTL/batches previos se reconstruyen por hash; lógica productiva/SQL/RLS intactos. Guard local de URL sigue estricto: el primer nombre de copia falló8setup y se corrigió a la forma existente de10hex. Nombres/copias se reservan explícitamente y se limpian sólo bajo la invocación propia. Default376/376, concurrencia1/30min. Sin staging/producción.
