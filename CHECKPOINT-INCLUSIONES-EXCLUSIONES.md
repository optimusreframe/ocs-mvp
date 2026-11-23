# Selección aprobada y publicada · checkpoint 2026-11-23

Destino confirmado: **https://github.com/optimusreframe/ocs-mvp**, repositorio existente público. No se crea otro ni se cambia visibilidad. Publicar en este destino hace públicos los archivos seleccionados. El usuario aprobó esta selección con «Pushealo». El checkpoint `08733a7` fue subido a `main` y su árbol remoto se verificó contra los 3.063 archivos locales.

## Incluido en GitHub

| Ruta / categoría | Contenido y motivo |
|---|---|
| `src/` completo | Frontend, CSS, SDKs/controladores, ES/EN, demo y pruebas; incluye WIP T2373 declarado |
| `server/` completo revisado | API, auth/permisos, servicios, proveedores/worker boundaries, esquemas, fixtures sintéticos y pruebas |
| `packages/` | Dominio y contratos puros con tests |
| `scripts/` | Build/seguridad/packaging/validación y preparación reproducible del checkpoint |
| `.github/workflows/` | CI existente y Pages manual existente, sin ejecutar ni cambiar Pages |
| `index.html`, Vite, `package.json`, `package-lock.json`, `.gitignore`, `.env.example` | Entradas/configuración/dependencias reproducibles y ejemplo sin secretos |
| README, PRIMERO-AQUI, roadmap y `docs/` curados | Handoff, arquitectura, diseño/skills, 40 criterios, resultados y ADRs |
| Herramientas `tasks/*.mjs`/aceptación seleccionadas y documentos que consumen sus tests | Evitar que un clon falle por archivos ignorados indispensables |
| `Airtable/*.md` (2 archivos) | Metadatos/tipos de campos y flujo; revisados como mapas sin filas/clientes |
| `CLaim Wizard/*.md` (5 archivos) | Mapa funcional/documental/reglas/grafo textual sin expedientes ni datos de clientes |
| `docs/waves/` (índice y T2370–T2372) | Referencia suficiente para explicar el punto actual; sin logs ni cientos de duplicados |

Las 478 migraciones tenant y 10 de control plane **sí se incluyen**: son necesarias para reconstruir/verificar el esquema; no son basura histórica. Se conservan pruebas y fixtures sintéticos necesarios aunque su nombre tenga una wave antigua.

## Excluido de Git y conservado localmente

| Ruta / categoría | Motivo / alternativa |
|---|---|
| `node_modules/` | Dependencias instaladas y binarios regenerables; usar `npm ci` con lockfile. No eliminar de la máquina |
| `dist/` y `.local-release/` | Artefactos regenerables y 895 candidatos históricos (aproximadamente 6,4 GiB en disco); el repo conserva recetas/validadores, no sus copias |
| `docs/waves/local-archive/` y alias históricos | 2.327 waves antiguas archivadas localmente; inventario y SHA privados; sólo tres informes recientes publicados |
| `tasks/evidence/`, `tasks/checkpoints/` privados | Logs/cookies potenciales, capturas y datos de fixtures; publicar sólo resumen saneado |
| `AUDITORIA_LOCAL_2026-11-11/`, ZIP/HTML de auditorías y notas históricas sin uso | Duplicados masivos de referencia, no runtime ni handoff vigente |
| `upload/` (PDF, XLSX, imágenes y vídeo originales) | Archivos fuente no auditados para publicación; no leer/extraer clientes para limpiar Git |
| `CLaim Wizard/graphify-out/` y cachés generadas | Derivados repetibles de los mapas, sin función del runtime |
| `.env` reales, credenciales, claves/certificados privados, tokens, DBs y backups | Nunca versionar secretos ni documentos de clientes; usar configuración local/vault y datos sintéticos |
| `.git`, carpetas de preparación, temporales, logs y `.DS_Store` | Estado local/herramientas, no código de plataforma |

No se excluyen módulos funcionales ni se redefine el roadmap. El candidato contiene 3.063 archivos (aproximadamente 35 MB). El manifiesto privado `tasks/checkpoints/2026-11-23/candidate-manifest.json` enumera cada ruta, modo, tamaño y SHA256. La instalación limpia reproduce dependencias sin copiar node_modules. Las cadenas explícitamente sintéticas de pruebas de seguridad no son credenciales reales; se revisan por patrón y contexto, no se sustituyen por secretos.

## Publicación verificada

1. Selección aprobada explícitamente por el usuario.
2. Árbol candidato validado desde instalación limpia; resultados y límites en el checkpoint.
3. Historiales remoto y local conservados mediante dos padres del commit, sin force push.
4. Checkpoint publicado en `main`; árbol GitHub idéntico al manifiesto local aprobado.
5. No se lanzó ningún workflow para este commit; Pages sigue manual, sin despliegue nuevo ni proveedores conectados.
