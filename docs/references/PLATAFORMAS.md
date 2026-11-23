# Referencias: qué reutilizar y qué no

| Plataforma | Material conservado | Uso previsto | Límite |
|---|---|---|---|
| Airtable | [Mapa de esquema](../../Airtable/00_LEEME.md): campos, tipos, agrupaciones, filtros y controles | Vistas configurables, backlog operativo y criterios de tabla | Sin celdas, filas, personas, importes ni notas; no abrir una vista real de clientes para desarrollar |
| ClaimWizard | [Mapa funcional](../../CLaim%20Wizard/00_LEEME.md): navegación, documentos/tokens, reglas y grafo textual | Cobertura de módulos y flujos del sistema de Public Adjusters | Sin expedientes/documentos/pagos/clientes; no copiar código propietario ni ejecutar acciones en la cuenta |
| Google Sheets | Contratos/adaptadores financieros readonly locales | Captura acotada de fuentes, versionado/procedencia/frescura y revisión | No es fuente productiva ratificada ni una sincronización viva; no escribir Sheets |
| Google Drive | Sin proveedor activo acreditado | Futuro adaptador autorizado para leer documentos/fuentes con scopes mínimos | No usar enlaces públicos como storage privado, no guardar tokens en frontend/Git, no conectar sin aprobación |
| Apple / skills UI | [Proceso de diseño](../architecture/DISENO-Y-SKILLS.md) | Jerarquía, legibilidad, interacción y acabado corporativo | Referencia de diseño, no stack/backend ni producto ya certificado |

Las carpetas locales con graph HTML/JSON derivados o auditorías son duplicados de referencia, no requisitos del runtime. Los mapas Markdown sin registros se proponen para Git; los originales con datos o archivos no revisados permanecen locales. Ejemplos de desarrollo deben ser sintéticos y no reutilizar identificadores de expedientes reales.

Integración futura común: proveedor aprobado→credencial server-side/vault→adapter→sobre mínimo con source/version/hash→quarantine o staging por agencia→matching explicable→revisión humana→transacción/outbox/auditoría. No saltar directamente de una hoja, inbox o Drive a crear clientes/claims/firmar/enviar.
