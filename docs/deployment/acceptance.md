# Acceptarea VolunTrack

Acoperirea P16 urmează inventarul cerințelor din fișa proiectului. Pentru
rezultatele unei runde se folosește revizia publicată și se consemnează separat
probele locale, cele prin Cloudflare Access și cele pe dispozitiv fizic.
[Fișa proiectului](../agents/PROJECT-BRIEF.md) · [Inventarul ecranelor](../agents/ARCHITECTURE.md#screen-inventory)

| Cerință P16 din fișa proiectului | Implementare și probă reproductibilă |
| --- | --- |
| Conturi și roluri | DS-001, DS-002 și DS-011. Suitele identity, administration și Playwright verifică sesiunea, aprobarea, starea invitației și separarea atribuțiilor. |
| Eligibilitate și planificare | DS-002, DS-008 și DS-009. Teste pentru vârstă, disponibilitate, instruire, identitate, limite zilnice, intervale și pauze, inclusiv migrarea și tranzacțiile de publicare. |
| Înscrieri, repartizări și capacitate | DS-003–005 și DS-009. Suita participation verifică FIFO, competiția pentru ultimul loc, înlocuirea, termenele, repornirea și eliberarea ofertelor. |
| Prezență și pontaj | DS-005, DS-006 și DS-010. Suitele attendance și Playwright verifică QR-ul, confirmarea, plecarea, pauzele, corecția auditată și validarea la expirarea ferestrei. |
| Mesaje și notificări | DS-007. Suitele messaging și Playwright verifică accesul, citirea, actualizarea între sesiuni și reluarea conexiunii. Confirmarea în inboxul Resend rămâne probă separată de acceptarea furnizorului. |
| Statistici și documente | DS-006, DS-010 și DS-012. Suitele reporting, documents și official-documents verifică pontajul validat, numerotarea, PDF-urile demonstrative și emiterea autorizată. |
| Protecția datelor | Suitele privacy-retention, documents și messaging verifică retenția, izolarea, ștergerea și accesul autorizat. Utilizarea datelor reale urmează criteriile din documentația GDPR. |
| Bază relațională, migrări și seed | Schema Prisma conține 50 de modele. Suitele foundation și integration verifică migrările reale și păstrează agregatele istorice separat de fixture-urile sintetice. |
| OpenAPI, Docker, CI și HTTPS | Backendul documentează API-ul OpenAPI. Docker Compose izolează testele. Workflow-urile verifică ledgerul, aplicația, securitatea, cotele și regulile Caddy. Accesul public folosește HTTPS și schema operațională rămâne internă. |
| Istoric, decizii și jurnal AI | Istoricul reviziei `afa0ddd` conține 107 commituri în 11 zile de autor distincte. Registrul depășește cele 8 decizii aprobate. Jurnalul consemnează activitățile efective cu AI, inclusiv această rundă. |

[Suite backend](../../backend/test) · [Scenarii Playwright](../../frontend/tests) · [Decizii aprobate](../agents/DECISIONS.md) · [Jurnal AI](../../AI_LOG.md)

## Probe care depind de mediu

Verificarea prin Cloudflare Access, furnizorii R2 și Resend, camera fizică și
restaurarea se raportează pentru revizia instalată. Probe locale ca emularea
camerei sau furnizorul S3 de test nu înlocuiesc dovezile din staging. Regulile
pentru PITR și acceptare sunt în runbook. [Runbook](runbook.md)
