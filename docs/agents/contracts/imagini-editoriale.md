# Imagini editoriale

## C-013 · API pentru imagini editoriale
- **Status:** approved
- **Confirmed:** 2026-11-30
- **Interface:** REST sub `/media`, documentat în `GET /openapi.json`.
- **Public:** `GET /media/platform` întoarce `image`. `GET /media/catalog?eventIds=...` întoarce `covers` pentru până la 50 de identificatori separați prin virgulă. `GET /media/events/:eventId` întoarce `cover` și `gallery` pentru un eveniment publicat. Un descriptor are `id`, `width`, `height`, `altText` și `url`. `GET /media/assets/:id` livrează WebP după verificarea vizibilității curente. Toate răspunsurile media folosesc `Cache-Control: no-store`.
- **Administration:** GET și POST la `/media/admin/platform` listează și încarcă imaginea platformei. GET la `/media/admin/events/:eventId` listează imaginile autorizate, iar POST la `/media/admin/events/:eventId/:kind` încarcă o ciornă `cover` sau `gallery`. Încărcarea primește octeți prin `application/octet-stream` sau un tip media de imagine. GET la `/media/admin/assets/:id` afișează previzualizarea. PUT la `/media/admin/assets/:id/publication` cere `rightsConfirmed: true` și `altText` obligatoriu la galerie. DELETE la `/media/admin/assets/:id` ascunde imaginea și programează curățarea. `GET /media/admin/usage` este pentru administrator. Rutele private urmează C-004 și limitele D-050.
- **Consumers:** [Teste HTTP, PostgreSQL și S3](../../../backend/test/media.integration.test.js) și viitorul client OpenAPI. C-005 continuă să furnizeze catalogul de evenimente.
- **Evidence:** D-031, D-050 și planul consolidat aprobat.
