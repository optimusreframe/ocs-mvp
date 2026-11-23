# ClaimWizard Export Map — consulta FRC

Este directorio contiene un mapa funcional de ClaimWizard basado en la sesión ya abierta por el usuario. Se mantiene un alcance estrictamente de lectura: no editar, guardar, crear, eliminar, asignar, exportar ni enviar nada en ClaimWizard.

## Archivos

- [01_MAPA_PLATAFORMA.md](01_MAPA_PLATAFORMA.md): mapa de secciones, módulos, rutas, controles y cobertura de inspección.
- [02_DOCUMENTOS_Y_TEMPLATE_ENGINE.md](02_DOCUMENTOS_Y_TEMPLATE_ENGINE.md): generación de documentos, tokens, snippets, asuntos y resultados de descarga.
- [03_REGLAS_Y_AUTOMATIZACIONES.md](03_REGLAS_Y_AUTOMATIZACIONES.md): action items, eventos, alerts/conditions, mensajería y acceso al portal.
- [04_GRAFO.md](04_GRAFO.md): grafo Mermaid de componentes y flujos observados.
- `graphify-out/`: JSON del grafo, HTML interactivo e informe de análisis generados solo desde estos cinco documentos locales.

No contiene datos de clientes, documentos completados, cheques, datos bancarios ni valores de configuración de FRC. Los controles de descarga de plantillas fallaron en ClaimWizard, así que no se incluye ningún archivo de FRC descargado.

## Estado de cobertura

El mapa cubre las secciones y submenús visibles de la plataforma, la estructura general de sus tablas/vistas y el motor documental, dentro de una inspección de solo lectura. “Completo” aquí significa inventario de lo visible sin abrir datos reales ni ejecutar acciones; no certifica el interior de cada uno de los 195 reportes o todos los editores. La pantalla The Board quedó cargando.

## Alcance y límites

Se mapearon pantallas generales, submenús de Admin, opciones de plantillas y documentación pública listada en The Library. No se abrieron expedientes individuales, registros de clientes, pagos, claim documents ni portales autenticados. Los formularios que podrían guardar cambios o ejecutar acciones no se probaron.

### Secciones aún no verificadas en profundidad

No se inspeccionaron por dentro Account Summary, acciones de prueba/render, editores de templates/snippets, configuración interior de todos los workflows ni cada uno de los 195 reportes. Se documenta como observado lo que la interfaz permitió ver; las inferencias están identificadas en cada sección.
