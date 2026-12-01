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

## Verificări pentru revizia de aplicație `303115d`

- PostgreSQL local a trecut cele 16 suite backend, cu 162 de teste trecute.
  Cinci verificări dependente de baza de cote sunt omise în acea suită și
  sunt acoperite de rularea dedicată. Suita dedicată a trecut 7 teste,
  inclusiv regresia pentru fereastra mobilă. Migrarea izolată și regresia
  Caddy pentru schema OpenAPI au trecut.
- Playwright a trecut toate cele 106 scenarii Chromium, inclusiv 88 de
  scenarii vizuale și de accesibilitate. Testele folosesc sesiuni simultane,
  PostgreSQL real sau fixture-uri de design potrivit scenariului. Regresia
  în trei sesiuni verifică notificarea propunerii, citirea persistentă,
  solicitarea fizică, desemnarea și actualizarea rezultatului. Altă probă
  verifică avertismentul pentru modificări nesalvate, publicarea unei
  ciorne incomplete și ștergerea ei.
- Selectorul a trecut și probele Chromium cu profilurile mobile Pixel 7
  și iPhone 13. Probele pe dispozitive fizice rămân separate.
- Auditul npm de producție a raportat zero constatări după actualizarea
  `cross-spawn` la 7.1.2. Buildurile TypeScript și Vite, lintul frontend
  și lintul registrului au trecut.
- Pe PR #14 au trecut Backend CI, Frontend CI și verificarea release-ului
  pentru `303115d`. [Rezultatele CI](https://github.com/Spanu1629/platforma-voluntariat/pull/14/checks)

[28 de capturi sintetice](../design/screens/implementation/retest-303115d/README.md)

## Verificarea livrării din 1 decembrie

- Staging a răspuns prin HTTPS cu certificat valid și HTTP 302 de la
  Cloudflare Access. Prin sesiunea operațională SSM am verificat
  autentificarea în Chromium a unui coordonator și a unui voluntar
  sintetic pe revizia deja instalată `afa0ddd`.
- Stackul era în `UPDATE_COMPLETE`, hostul era online în SSM și
  containerele backend, Caddy și Cloudflare Tunnel erau sănătoase. Cele
  două instanțe RDS erau disponibile, private și cu retenție nativă de o
  zi. Ultima copie verificată avea marcajul de finalizare, arhivă nenulă,
  criptare AES256 și retenție de șapte zile. Observațiile de cotă R2 și
  Resend erau valabile la acea probă.
- Verificările PR au trecut pentru codul aplicației `303115d`. Jobul
  manual OCI a semnalat metadate de pachete din imaginea Node Alpine
  schimbată între runnere. Imaginile construite local pe digestul
  anterior au trecut SHA-256 și Gitleaks. Revizia `1dc517a` fixează
  acel digest în Dockerfile și păstrează scanarea straturilor. Artefactele
  ARM pentru `1dc517a` au fost reconstruite local. SHA-256 și scanarea
  Gitleaks a imaginilor și a straturilor au trecut.
  [Rularea OCI inițială](https://github.com/Spanu1629/platforma-voluntariat/actions/runs/46601449019) ·
  [Reluarea cu digest fixat](https://github.com/Spanu1629/platforma-voluntariat/actions/runs/46603420150)
- În timpul buildului sesiunea AWS a expirat. Încercarea de reînnoire
  automată a primit `ValidationException / INVALID_REQUEST`. Pentru
  această revizie, publicarea și scanarea ECR, migrarea în staging,
  restaurarea copiei de după migrare și scenariile browser pe release
  așteaptă o sesiune AWS validă. Primirea emailurilor în inboxul de test,
  accesul autentificat în browserul public și camera pe telefon fizic
  rămân probe separate. [Runbook](runbook.md)
