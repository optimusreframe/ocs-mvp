# ADR0018 · displayName como setting canónico de presentación

Estado: implementado y verificado localmente en T2337 dentro del alcance aprobado; sin aprobación de despliegue.

Scope33 requiere nombre visible editable. display_name se inicializaba en provisioning y SQL272 lo excluía del rolapp porque no existía ruta de edición. No consta decisión humana de inmutabilidad. El ID UUID y memberships siguen siendo identidad; displayName no se usa como selector ni frontera de autorización.

Se amplía exclusivamente el grant por columna UPDATE(display_name), siguiendo los settings ya expuestos por PATCHcompany-profile. Esta ruta Admin no delegable revalida identidad/principal/member/agency actual, lock yIf-Match, registra ledger atómico y audit sólo nombres de campos. Mantener UPDATEtable/id/status ycreación/borrado denegados. Misma frontera de confianza DBapp que legal_name/settings_version: no promete aislamiento ante credenciales app comprometidas.

Alternativa descartada: segundo endpoint/rol/function de rename con otro counter duplicaría writer/ledger ycomplicaría atomicidad con perfil. Hacer nombre alias delegalName impediría editar metadatos privados independientemente deetiqueta pública. Mutar/reemplazar ownerselectedAgency porrename retiraría SDK/journal yconfundiría etiqueta con autorización. Elperfil verificado almacena nombre/version actuales; selectedAgency permanece owner estable, presentación deriva delperfil.

SQL468 append-only yshape helper específico deaudit; anteriores migraciones intactas. Demostrar con PG, permisosnegativos, versiónmonotónica, NativeAdmin/Portal yevidencia ignorada. No habilita infraestructura ni producción. C33-02 local puede quedar verificado, módulo33 exige auditoría de14criterios yexternos pendientes.
