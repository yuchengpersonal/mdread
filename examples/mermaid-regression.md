# Library book checkout workflow

A fictional library example for Mermaid regression coverage.

```mermaid
flowchart LR
  A["Reader request<br/>Choose a book"] --> N["Check library card"]
  N -->|Available| P[(Available shelf)]
  N -->|Reserved| T[(Reservation list)]
  N -. Due reminder .-> D[(Reminder queue)]
  N -. Help requested .-> R[Ask librarian]
  P --> M[Prepare checkout]
  T --> M
  D --> M
  C["Browse catalog<br/>Search books"] --> M
  M --> Q["Choose edition<br/>Check availability"]
  X[Book catalog] --> Q
  Q --> F["Confirm loan<br/>Check library rules"]
  F --> AD[Print receipt]
  AD --> E[Update inventory]
  E --> V[Display confirmation]
```
