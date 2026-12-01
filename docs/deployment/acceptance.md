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

## Trasabilitatea deciziilor active

| Decizii aprobate | Aplicare și evidență |
| --- | --- |
| D-002 | Scope-ul provine din brief și răspunsurile documentate. Confirmările partenerului pentru activarea cu date reale rămân criterii de acceptare. |
| D-003, D-005, D-009 | Monolitul modular, PostgreSQL, Compose, Prisma, joburile persistente și SSE sunt verificate prin build și suitele foundation, participation, attendance și messaging. Stockholm și cele două RDS private au fost verificate în sesiunea AWS. |
| D-006, D-055 | Seed-ul de agregate istorice și generatorul de runde sintetice sunt distincte. Scriptul de runde și testele sale păstrează evidențele precedente. |
| D-007, D-015, D-038, D-039, D-054 | Suitele attendance și regresiile browser acoperă codul QR temporar, confirmarea și stările distincte, scanările și pauzele, joburile de închidere și corecțiile auditate. Camera fizică rămâne probă de acceptare. |
| D-008, D-010, D-011, D-018, D-019, D-051 | Capturile DS și testele Axe verifică temele, secțiunile, caruselul, viewporturile și compozițiile existente. |
| D-012, D-013, D-032, D-034 | Suitele eligibility și attendance verifică vârsta, ziua locală, durata, disponibilitatea, limitele și pauzele, instruirile și permisiunea distinctă de confirmare. |
| D-014, D-033, D-036, D-037, D-052 | Suitele planning și participation acoperă publicarea, accesul, proiecțiile, concurența, FIFO, expirarea și înlocuirea. Regresiile browser verifică erorile pe tură, ștergerea în siguranță și proiecția ofertei. |
| D-017, D-042, D-043 | Suitele documents, official-documents, attendance și Playwright acoperă verificarea fizică, invalidarea datelor, emiterea și numerotarea PDF. Asociația gestionează documentele și semnarea în afara aplicației. |
| D-020, D-021, D-022, D-023, D-025, D-026, D-027, D-030, D-049, D-053 | Suitele identity, administration și Playwright verifică bootstrapul, rolurile și delegările, aprobările, parolele, limitele, invitațiile, linkurile consumate, sesiunea și acordarea accesului după verificarea emailului. |
| D-024, D-028, D-029, D-047 | Suitele identity și messaging acoperă generatorul, idempotency, coada și condițiile de trimitere. Șabloanele și expeditorul folosesc configurația aprobată. Primirea mesajului de recuperare prin Resend a fost confirmată în proba cu Gmail. |
| D-031, D-050 | Suitele media și provider-quota verifică validarea fișierelor, publicarea și retragerea, limitele și izolarea. Proba R2 pe revizia instalată a trecut conform rezultatului de mai jos. |
| D-044, D-045 | Suitele privacy-retention, messaging și documents verifică retenția, ștergerea și accesul. Procedura, aprobările furnizorilor și activarea cu date reale sunt explicate în [documentația GDPR](../privacy/GDPR.md). |
| D-046, D-048 | Suitele messaging și reporting verifică accesul, citirea și agregarea datelor validate. |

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

## Verificarea infrastructurii înainte de rollout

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
  acea etapă, publicarea ECR și rolloutul au fost suspendate până la
  reautentificare. Rezultatele după reluare sunt documentate mai jos.
  [Runbook](runbook.md)

## Revizia publicată `1dc517a`

- Cele trei imagini ARM existente au fost publicate în ECR după
  verificarea digesturilor. Scanările Basic au trecut fără constatări
  High sau Critical. Migrările `20261201010000_operational_notice_inbox`
  și `20261201020000_planning_remove_unused` au trecut. Etichetele
  backend și edge confirmă revizia `1dc517a`. Backendul, edge și tunelul
  au devenit sănătoase. Ruta publică a răspuns cu certificat TLS valid
  și redirect Cloudflare Access.
- Copia S3 `20261201T083935Z` a fost restaurată în 5 secunde într-un
  PostgreSQL fără acces la rețea. Proba a verificat marcajul copiei și
  prezența migrării, a parcurs jurnalul de ștergeri și a izolat din coadă
  emailurile aflate în așteptare. Proba PITR nativă rămâne în ordinea
  aprobată după validarea Primary și dezafectarea staging.
- În Chromium, prin accesul operațional SSM la instanța publicată, au
  trecut datele și capacitățile, coordonatorii afișați nominal, blocarea
  acceptării și cererea de verificare fizică, notificarea și citirea ei,
  aprobarea delegată, disponibilitatea până la 24:00, respectarea
  capacității la accept și retragere, istoricul, FIFO la eliberare și
  refuz, acceptarea concurentă pentru ultimul loc, înlocuirea unei
  repartizări, expirarea automată a ofertei la începutul turei și publicarea blocată cu detalii și ștergerea ciornei.
- R2 a trecut încărcarea, publicarea, citirea și retragerea galeriei
  sintetice. Workerul a finalizat ștergerea celor două imagini retrase
  în proba R2. Certificatul și raportul PDF demonstrative s-au deschis
  în sesiunea coordonatorului, iar voluntarul a văzut emiterea în
  „Documentele mele”. QR-ul semnat a trecut cu video virtual în browser,
  inclusiv izolarea rolurilor, sosirea, confirmarea, pauza, plecarea și SSE. Proba unui pontaj sintetic din runda anterioară a confirmat validarea după expirarea ferestrei. Un mesaj privat și confirmarea citirii au fost sincronizate între două sesiuni.
- Recuperarea parolei trimisă din browser către destinatarul dedicat
  Resend a produs un job `RESET_PASSWORD` în starea `SENT` după o
  singură încercare. Titularul a confirmat și primirea emailului de recuperare în inboxul Gmail de test. [Destinatarii de test Resend](https://resend.com/changelog/sending-test-emails)
- Prin ruta publică Cloudflare Access, sesiunea autentificată de
  administrator a afișat cererea sintetică și a desemnat coordonatorul
  pentru verificare. Coordonatorul a consemnat rezultatul pe contul
  sintetic, iar sesiunea voluntarului a deblocat acceptarea. Schimbarea
  prenumelui sintetic a invalidat verificarea și a blocat din nou acceptarea.
- Raportul pe eveniment a afișat orele validate. Editarea evenimentului
  și anularea motivată a turei sintetice au trimis notificările așteptate.
- Telefonul fizic a scanat QR-ul de staging pentru sosire și plecare.
  Sesiunea coordonatorului a primit sosirea, a confirmat-o și a afișat
  plecarea după a doua scanare. Pontajul turei fizice a rămas în curs în
  fereastra permisă. Validarea automată după expirare a fost verificată
  separat pe pontajul sintetic din runda anterioară.
- Primele încercări R2, PDF și QR au expus probleme în scripturile de
  probă. Scripturile au fost ajustate pentru citirea din același context
  de browser, contractul PDF și selectarea turei exacte. Probele repetate
  au trecut pe aceeași aplicație.
- Verificările de staging pentru release sunt încheiate. Responsabilul a
  acceptat staging și a aprobat promovarea la 1 decembrie 2026.

[Capturi din staging](../design/screens/implementation/staging-1dc517a/README.md)

## Primary · 1 decembrie 2026

- Revizia de aplicație `1dc517a` folosește aceleași trei digesturi ECR
  scanate în staging. Cele 13 migrări au trecut pe baza PostgreSQL proprie.
  Înainte de inițializarea administratorului erau zero conturi, evenimente
  și repartizări. Backendul, Caddy și conectorul dedicat au devenit sănătoase.
- Certificatul public a trecut validarea HTTPS. DNS-ul răspunde prin
  Cloudflare, iar Access redirecționează vizitatorii fără sesiune de pe
  paginile aplicației și API sub politica restrânsă `VolunTrack Testers`.
  Tunelul folosește HTTPS către Caddy, cu numele originii și CA dedicată.
- Prin conexiunea privată SSM, Chromium a verificat pe desktop și mobil
  catalogul gol, autentificarea, opțiunea de sesiune persistentă
  dezactivată implicit, redirectul unei rute protejate, politica de
  confidențialitate, tema și lățimea adaptivă. Originea a răspuns cu 200 la
  readiness și catalog, cu 401 la profil fără sesiune și cu 404 la OpenAPI.
- PostgreSQL a negociat TLS 1.3 cu CA AWS și `sslmode=verify-full` și a
  respins o CA străină. Proba R2 a comparat octeții WebP scriși și aduși
  din bucketul Primary, a șters obiectul de probă și a reconciliat cota.
  Resend a acceptat mesajul de probă Primary la destinatarul dedicat al
  furnizorului. Primirea în Gmail a fost confirmată în staging.
- Copia S3 Primary `20261201T091443Z` a fost restaurată în 5 secunde într-un
  container PostgreSQL fără rețea, cu verificarea jurnalului de ștergeri
  și izolarea trimiterilor. RDS are deja o zi de retenție a backupurilor
  automate. Proba nativă este consemnată mai jos.
- Titularul a inițializat administratorul Primary. În sesiunea sa Edge,
  prin Cloudflare Access și HTTPS public, au trecut redirectul de după
  login, gestionarea evenimentelor, utilizatorii, administrarea,
  notificările, profilul, conexiunea SSE, politica `no-store` pentru
  profil și blocarea programului rezervat voluntarilor. Catalogul rămâne
  gol. Conturile și datele sintetice aparțin stagingului. Evenimentul
  demonstrativ, invitațiile și accesul participanților au etape proprii.
- Ambele servere DNS autoritative, Cloudflare și Google au răspuns
  pentru apex. Din AWS Stockholm, DNS normal și HTTPS au ajuns la
  Cloudflare Access. Pentru cache-ul negativ al rețelei locale a fost
  folosit temporar rezolvatorul securizat Cloudflare în profilul Edge
  dedicat. Odată ce DNS-ul implicit a răspuns în Windows și WSL,
  setarea temporară Edge a fost retrasă.

[Capturi Primary în ambele teme și la ambele dimensiuni](../design/screens/implementation/primary-1dc517a/README.md)

### Verificare după dezafectarea staging

- PR #14 a intrat în `main` prin `ada50d9`, după acceptarea publică și CI.
  CloudFormation a terminat actualizarea `WithStaging=no`. Containerele,
  volumele, rețeaua și timerul de backup staging au fost retrase.
- Ruta, CNAME-ul, tunelul și aplicația Access staging au fost eliminate.
  Bucketul și cheia R2 staging au fost retrase de la furnizor. Prefixele
  S3 de backup și jurnal staging sunt goale. Backupurile Primary rămân
  prezente. Parametrii staging au fost eliminați, iar rolul de cote
  staging are login dezactivat. Contul AWS a raportat planul Free activ
  și 120 USD în credite la ultima verificare.
- Cheia `voluntrack-staging` a fost revocată din Resend. După
  reîncărcarea inventarului a rămas listată cheia `voluntrack-primary`.
- După eliberarea slotului staging, RDS a restaurat Primary într-o
  clonă privată, criptată, fără backend conectat, la
  `2026-12-01T13:46:56Z`. Vechimea punctului la inițiere a fost de 264
  secunde. Verificarea completă a durat 883 de secunde. Clona a avut
  13 migrări, un administrator, zero evenimente și zero repartizări.
  Query-ul de verificare a folosit TLS 1.3 cu CA RDS. Jurnalul din S3
  a fost reaplicat și izolarea trimiterilor a fost verificată.
  [Procedura de restaurare](../privacy/restore.md#restaurare-controlată)


### Recuperarea ofertelor după restart în hosting

La 1 decembrie 2026, backendul `1dc517a` a rulat pe EC2 Stockholm cu o
bază PostgreSQL separată, date sintetice, rețea Docker internă și email
dezactivat. API-ul a emis două oferte pentru ture viitoare. Termenul
uneia a trecut în timp ce backendul era oprit. Ambele oferte și joburile
lor au rămas în aceeași bază. După pornire, oferta validă și-a păstrat
termenul inițial. API-ul a respins oferta expirată cu HTTP 409, iar
workerul a oferit locul exact următorului candidat eligibil FIFO.
A doua repornire a păstrat termenul noii oferte și o singură notificare.
Candidatul următor a rămas în așteptare. Containerele și rețeaua probei
au fost eliminate. Backendul Primary a rămas sănătos.


### Informarea GDPR pentru Primary

Revizia `cbf0d24` a reutilizat artefactele ARM scanate de GitHub Actions.
ECR a confirmat digesturile și zero constatări High sau Critical.
Primary a pornit cu backendul, Caddy și tunelul sănătoase. Prisma a
găsit cele 13 migrări aplicate. În browser am confirmat versiunea
`2026-12-01.1` și mențiunea Stockholm în română și engleză.
Cloudflare a afișat regula de limitare la edge activă. Evenimentul
publicat și organizatorul atribuit au rămas în baza Primary.


### Accesul public pentru pilot

După consemnarea încadrării pilotului la art. 35, am retras aplicația
Cloudflare Access pentru `voluntrack.dev`. DNS, Tunnel, HTTPS și
limitarea la edge au rămas active. Dintr-un browser fără sesiune am
deschis evenimentul, autentificarea și formularul de înregistrare direct.
Paginile de personal redirecționează la autentificarea VolunTrack.
API-urile private au returnat 401, OpenAPI a returnat 404, iar cererea
fără CSRF a primit 403. Răspunsul privat include `no-store`.

Formularul de înscriere a returnat HTTP 202 pentru aliasul deja înregistrat
al organizatorului. Proba confirmă traseul public, afișarea informării și
răspunsul fără enumerarea conturilor. Contul și atribuirea au rămas
aceleași. Înregistrarea și activarea unui cont nou fac parte din pilot.
[Încadrarea DPIA](../privacy/GDPR.md#încadrarea-necesității-dpia-pentru-pilotul-p16)
