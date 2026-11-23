# Grafo de componentes ClaimWizard → OCS

```mermaid
flowchart LR
  App[ClaimWizard] --> Shell[Barra global / alertas]
  App --> Work[Workbench]
  App --> CRM[Clients / Companies / Staff]
  App --> Calendar[Schedule]
  App --> Reports[Reports]
  App --> Admin[Admin]
  App --> Library[The Library]

  Work --> Dashboard
  Work --> Claims[Open Claims]
  Work --> Actions[Action Items]
  Work --> Board[The Board]
  Work --> Messages
  Claims --> Claim[Claim record]

  Admin --> CompanySetup
  Admin --> Permissions[Group Permissions]
  Admin --> Folders[Default File Folders]
  Admin --> Portal[Portal Configuration]
  Admin --> Segments[Contact Segments]
  Admin --> Workflows[Action Item Workflows]
  Admin --> Events[Claim Activity Events]
  Admin --> Conditions[Claim Alerts and Conditions]
  Admin --> Templates[Templates]
  Admin --> Archiving[Email Archiving]

  Events --> ActivityLog
  Events --> Conditions
  Conditions --> Dashboard
  Conditions --> Claims
  Workflows --> Actions
  Actions --> Dashboard
  Claim --> Templates
  Templates --> Tokens[Token catalog]
  Tokens --> Document[DOCX / PDF output]
  Templates --> Test[Validate / Test Template]
  Claim --> Portal
  Portal --> PortalClient[Policyholder portal]
  Claim --> Email[Email subject formats]
  Claim --> Messages
  Library --> Guides[Guides / worksheets / reference links]
```

**Provenance:** enlaces entre pantallas Admin se observaron en el menú; entidades y flujos provienen de descripciones y controles de interfaz. Las rutas hacia OCS son una síntesis de diseño, no comportamiento verificado en ClaimWizard.
