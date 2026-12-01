# Open questions — VolunTrack

<!-- graffino-agentic:begin v1 -->
> Unknowns. Work that depends on an open question is out of scope until it is
> answered. Only the user answers; an agent never answers by guessing. An agent may
> write a `Proposed answer` the evidence supports; the question stays
> `investigating` until the user confirms it.
> Answered entries stay, with the answer and date, and usually become a D- or PATTERN-.
<!-- graffino-agentic:end -->

## Index
- Q-001 · Which technologies and architecture will the application use? · _answered_
- Q-002 · Ce reguli organizatorice de bază au fost confirmate? · _answered_
- Q-003 · Which installation, run, build, test and quality commands will the selected stack provide? · _answered_
- Q-004 · How will deployment, versioning and releases work?
- Q-005 · What visual tokens and supported viewport sizes should the application use? · _answered_
- Q-006 · Which screens and shared components should be designed first? · _answered_
- Q-007 · How will mocks and the running application be rendered and screenshotted? · _answered_
- Q-008 · Which Figma file will host Codex design review? · _answered_
- Q-009 · Ce date istorice ale partenerului sunt aprobate pentru seed? · _answered_
- Q-010 · Cum se verifică documentele minorilor înainte de participare? · _answered_
- Q-011 · Ce expeditor va livra emailurile reale ale pilotului? · _answered_
- Q-012 · Ce dovezi suplimentare sunt necesare pentru evaluare?
- Q-013 · Cum se generează și se eliberează documentele de voluntariat? · _answered_
- Q-014 · Cum se leagă lista de așteptare FIFO de repartizarea decisă de coordonator? · _answered_
- Q-015 · Cum se încarcă, verifică și șterge fotografia actului? · _answered_
- Q-020 · Cum validăm compatibilitatea cu AWS RDS și pg 9?
- Q-021 · Ce stocare temporară și ce retenție aprobă asociația pentru acte reale? · _answered_
- Q-022 · Ce șabloane, surse și semnatari aprobă asociația pentru emiterea oficială?
- Q-023 · Ce dovezi produc conturile, transferurile și restaurarea din staging?

### [Identitate si acces](questions/identitate-si-acces.md)
- Q-016 · Cum se activează și se administrează conturile privilegiate? · _answered_
- Q-017 · Ce limite inițiale folosim pentru încercările repetate de autentificare? · _answered_
- Q-018 · Ce acces are voluntarul înainte de verificarea emailului? · _answered_
- Q-019 · Cum remediem avertismentul din dependența Prisma? · _answered_

---

## Q-001 · Which technologies and architecture will the application use?
- **Status:** answered
- **Blocks:** None.
- **Who answers:** Project owner; partner organization or laboratory staff where applicable.
- **Answer:** 2026-11-18 — Separate React frontend and modular NestJS backend, PostgreSQL and Prisma, REST/OpenAPI, SSE, persistent PostgreSQL jobs, Jest, GitHub Actions and Docker Compose.
- **Recorded as:** D-003, D-005 and D-009.
- **Confirmed:** 2026-11-19

## Q-002 · Ce reguli organizatorice de bază au fost confirmate?
- **Status:** answered
- **Blocks:** Niciun blocaj funcțional pentru regulile documentate.
- **Who answers:** Responsabilul proiectului.
- **Answer:** 2026-11-19 — Responsabilul proiectului a confirmat vârstele și rolurile, programul și pauzele, instruirile, fluxul de repartizare, retragerile, prezența și pontajul, evidența documentelor și emiterea adeverințelor. Confirmarea privește regulile funcționale. D-002 rămâne aplicabil cerințelor atribuite partenerului care mai necesită confirmare.
- **Recorded as:** [D-012–D-017](decisions/reguli-organizatorice.md) și [brief-ul actualizat](PROJECT-BRIEF.md).
- **Confirmed:** 2026-11-19

## Q-003 · Which installation, run, build, test and quality commands will the selected stack provide?
- **Status:** answered
- **Answer:** Folosește Node.js 24. Pentru backend rulează `npm ci`, `npm run prisma:generate`, `npm run build` și verificările Compose consemnate în README. Pentru frontend rulează în `frontend/` comenzile `npm ci`, `npm run dev`, `npm run build`, `npm run typecheck`, `npm run lint` și `npm run test:e2e`. Comenzile frontend se adaugă în etapa de implementare.
- **Recorded as:** [Comenzile backend](../../README.md#verificarea-backendului) și planul frontend aprobat.
- **Confirmed:** 2026-11-30

## Q-004 · How will deployment, versioning and releases work?
- **Status:** open
- **Blocks:** Calendarul final al găzduirii Primary. Activarea cu date reale este urmărită la Q-022 și Q-023.
- **Who answers:** Project owner; partner organization or laboratory staff where applicable.
- **Proposed answer:** Public HTTPS with a containerized backend and managed PostgreSQL permitted under D-009. D-045 consemnează furnizorii producției. Rămân de verificat conturile și livrarea, restartul, SSE și persistența.
- **Confirmed choice:** 2026-11-26 — Cloudflare R2 Standard with the `eu` jurisdiction for production editorial images. Use S3-compatible storage in Docker for local development and testing. The dedicated delivery configures the account, buckets and credentials.
- **Answer:** 2026-11-30 — Responsabilul proiectului a aprobat deploymentul inițial cu date sintetice în Stockholm (`eu-north-1`), în contul său AWS Free Plan cu 100 USD credite și plafon de cheltuieli proprii de 0 USD. A acceptat Single-AZ, obiectivele RPO de 15 minute și RTO de patru ore și a autorizat ramura `feat/voluntrack-deployment`. El va fi administratorul inițial. Cele 30 de zile sunt o ipoteză de buget. Perioada online și data dezafectării rămân de stabilit. Activarea operațională urmează D-045, Q-022 și Q-023.
- **Finding:** Politica AWS pentru noua experiență refuză `iam:*Provider*`. Responsabilul a aprobat buildul și verificările GitHub Actions cu publicarea artefactelor identificate prin digest și operațiile AWS prin sesiune temporară autorizată în browser. [Politicile AWS pentru proiecte](https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html)
- **Confirmed choice:** 2026-11-30 — AWS Free Plan a respins șapte zile de retenție nativă RDS. Responsabilul a aprobat cel puțin o zi de PITR nativ, copii logice criptate în S3 privat cu expirare la șapte zile și puncte de recuperare la cel mult zece minute. Probe efective în cont validează RPO și RTO. A aprobat cote comune, persistente și fail-closed pentru R2 și Resend, limite sub cotele gratuite și verificarea consumului raportat. [Controale de cost](../deployment/cost-controls.md)
- **Confirmed choice:** 2026-12-01 — Responsabilul a păstrat instanța RDS de prezentare. Proba nativă PITR se face după publicarea și validarea mediului Primary, apoi după dezafectarea stagingului, când există capacitate pentru o instanță izolată în AWS Free Plan.
- **Finding:** Primary a publicat revizia de aplicație `1dc517a` la domeniul aprobat. CI și acceptarea autentificată au precedat integrarea PR #14 în `main`. CloudFormation a eliminat baza staging, iar calendarul final al mediului Primary rămâne de stabilit. [Raport de acceptare](../deployment/acceptance.md#primary--1-decembrie-2026)
- **Recorded as:** [D-031](DECISIONS.md#d-031--administrarea-publicarea-și-stocarea-imaginilor), for image storage.

## Q-005 · What visual tokens and supported viewport sizes should the application use?
- **Status:** answered
- **Blocks:** None.
- **Who answers:** Project owner; partner organization or laboratory staff where applicable.
- **Answer:** 2026-11-18 — The project owner approved the light and dark palettes, Fraunces and DM Sans, the spacing and interaction tokens, the responsive breakpoints and the 320 × 720 and 1440 × 900 reference viewports.
- **Recorded as:** [Design tokens and reference viewports](../design/DESIGN.md#tokens), under D-008.
- **Confirmed:** 2026-11-18

## Q-006 · Which screens and shared components should be designed first?
- **Status:** answered
- **Blocks:** None.
- **Who answers:** Project owner; partner organization or laboratory staff where applicable.
- **Answer:** 2026-11-18 — The project owner approved the shared component inventory and all twelve conceptual screens. The first mock sequence is DS-004, DS-005 and DS-010. Each screen enters the active registry as `draft` when its mock is created.
- **Recorded as:** [Component inventory](../design/DESIGN.md#component-inventory) and [conceptual screen inventory](../design/registry.yaml), under D-008.
- **Confirmed:** 2026-11-18

## Q-007 · How will mocks and the running application be rendered and screenshotted?
- **Status:** answered
- **Answer:** Folosește Playwright și Chromium cu versiuni fixate pentru machete și aplicație. Capturează la 320 × 720 și 1440 × 900 în light și dark cu date sintetice controlate. Păstrează referințele aprobate și capturează separat stările speciale. Publicarea pentru review folosește PNG de la Chromium către panoul Q-008 și verificarea dimensiunilor și aspectului la export.
- **Recorded as:** [Evidența vizuală](../design/CODEX.md#repo-owned-codex-review-record) și planul frontend aprobat.
- **Confirmed:** 2026-11-30

## Q-008 · Which Figma file will host Codex design review?
- **Status:** answered
- **Blocks:** None. Publicarea, accesul reviewerilor și comparația reviziilor se verifică la etapa de design.
- **Who answers:** Responsabilul proiectului.
- **Answer:** 2026-11-19 — Responsabilul proiectului a indicat [fișierul Figma existent](https://www.figma.com/design/QAC75bztvLOiXcU7oKRHEe) ca destinație de review pentru Codex.
- **Recorded as:** [Registrul local de review Codex](../design/CODEX.md#repo-owned-codex-review-record).
- **Confirmed:** 2026-11-19

## Q-009 · Ce date istorice ale partenerului sunt aprobate pentru seed?
- **Status:** answered
- **Blocks:** Niciun blocaj pentru agregatele confirmate. Datele personale și fluxul de verificare rămân tratate separat la Q-010 și Q-015.
- **Who answers:** Responsabilul proiectului.
- **Answer:** 2026-11-19 — Folosim exclusiv agregatele reale din EVENT.md pentru ediția din 20.12.2025, separate de pilot și datele sintetice. Setul confirmat cuprinde evenimentul, totalul de 24 de voluntari, distribuția pe opt roluri și cele patru intervale. Exclude înregistrările nominale, pontajele individuale, alocările și capacitățile pe combinație rol–tură, precum și orice date suplimentare indisponibile.
- **Recorded as:** [EVENT.md](../../EVENT.md#9-utilizarea-datelor-în-voluntrack) și D-006.
- **Confirmed:** 2026-11-20

## Q-010 · Cum se verifică documentele minorilor înainte de participare?
- **Status:** answered
- **Who answers:** Responsabilul proiectului.
- **Answer:** 2026-11-19 — Asociația întocmește și păstrează manual contractele, acordurile parentale unde sunt necesare și celelalte acte obligatorii. Coordonatorul le verifică înainte de participare și înregistrează în VolunTrack rezultatul, data și persoana responsabilă. Actele justificative nu se încarcă. Documentele neconfirmate sau condițiile legale neîndeplinite blochează participarea efectivă și check-in-ul. Responsabilul proiectului declară că organizația îndeplinește condițiile aplicabile. Declarația consemnează poziția sa.
- **Recorded as:** [D-012](decisions/reguli-organizatorice.md) și [D-042](decisions/gdpr-documente.md) · [Criterii de acceptare înainte de folosirea datelor reale](../privacy/GDPR.md#verificări-obligatorii-înainte-de-activarea-cu-date-reale).
- **Confirmed:** 2026-11-19

## Q-011 · Ce expeditor va livra emailurile reale ale pilotului?
- **Status:** answered
- **Who answers:** Responsabilul proiectului pentru domeniu, adresa expeditorului și URL-ul HTTPS de staging.
- **Confirmed choice:** 2026-11-20 — Resend prin API din prima livrare a modulului, cu configurare prin variabile de mediu, transport simulat pentru testele automate și acceptare după proba reală în staging. [D-028](decisions/identitate-si-acces.md#d-028--resend-prin-api-și-acceptarea-livrării-în-staging).
- **Answer:** 2026-11-30 — Responsabilul proiectului a confirmat `https://voluntrack.dev`, `https://staging.voluntrack.dev` și expeditorul `VolunTrack <noreply@mail.voluntrack.dev>`. A confirmat că domeniul `mail.voluntrack.dev` este verificat în Resend în Irlanda (`eu-west-1`), cu DKIM, SPF, DMARC și tracking dezactivat. Titularul a confirmat primirea în Gmail a emailului real de recuperare și a acceptat staging la 01.12.2026. Validarea furnizorului înainte de activarea cu date reale rămâne la Q-023.
- **Recorded as:** [Rezultatele testelor staging](../deployment/acceptance.md#revizia-publicată-1dc517a).

## Q-012 · Ce dovezi suplimentare sunt necesare pentru evaluare?
- **Status:** open
- **Blocks:** Stabilirea calendarului evaluării și a eventualelor dovezi suplimentare. Planificarea urmează cerințele universitare furnizate în prompt.
- **Answer:** 2026-11-30 — Prezentarea este joi, 3 decembrie 2026. Data evaluării, perioada de funcționare, calendarul pilotului și eventualele dovezi universitare suplimentare rămân de confirmat.

## Q-013 · Cum se generează și se eliberează documentele de voluntariat?
- **Status:** answered
- **Who answers:** Responsabilul proiectului.
- **Answer:** 2026-11-19 — VolunTrack generează certificatul de voluntariat și raportul de activitate pe baza datelor și orelor validate, cu câmpurile legale aplicabile. Coordonatorul autorizat descarcă documentele, le semnează extern și le înmânează voluntarului. Aplicația nu oferă semnătură electronică și nu cere încărcarea documentelor semnate. Numerotarea, auditul, anularea, reemiterea și marcajul demonstrativ sunt păstrate.
- **Recorded as:** [D-017](decisions/reguli-organizatorice.md#d-017--generarea-adeverințelor-și-semnarea-externă) · [Cerințele PDF](PROJECT-BRIEF.md#comunicare-documente-și-statistici) · [Verificări înainte de folosirea modelului oficial](../privacy/GDPR.md#verificări-obligatorii-înainte-de-activarea-cu-date-reale).

## Q-014 · Cum se leagă lista de așteptare FIFO de repartizarea decisă de coordonator?
- **Status:** answered
- **Who answers:** Responsabilul proiectului.
- **Answer:** 2026-11-19 — Voluntarul solicită participarea și declară disponibilitatea. Coordonatorul propune rolul și tura. La acceptare, un voluntar eligibil este confirmat automat dacă are loc sau intră în coada FIFO a combinației exacte rol–tură dacă locul lipsește. La eliberarea unui loc, sistemul oferă poziția primului candidat eligibil din acea coadă. Acceptarea ofertei confirmă repartizarea deja autorizată, fără altă aprobare, după reverificarea tranzacțională a eligibilității și capacității. Refuzul sau expirarea eliberează rezervarea și permite procesarea următorului candidat. Termenul configurabil este implicit 12 ore și cel târziu până la începutul turei. Retragerea individuală este permisă cu minimum o oră înainte, iar schimbarea rolului sau turei cere accept.
- **Recorded as:** [D-014](decisions/reguli-organizatorice.md#d-014--repartizare-propusă-de-coordonator-și-rezervări-tranzacționale) · [Fluxul din brief](PROJECT-BRIEF.md#înscrieri-prezență-și-ore).
- **Confirmed:** 2026-11-19

## Q-015 · Cum se încarcă, verifică și șterge fotografia actului?
- **Status:** answered
- **Who answers:** Responsabilul proiectului.
- **Answer:** 2026-11-19 — Încărcarea în VolunTrack este aprobată pentru verificarea identității și vârstei. Fotografia se transmite privat prin HTTPS și este accesibilă exclusiv coordonatorului autorizat pentru verificare. După aprobare sau respingere se șterge imediat, iar încărcările abandonate expiră automat. Rămân rezultatul, data și coordonatorul responsabil. Fotografia este exclusă din backupuri, loguri, exporturi, notificări și rapoarte. Accesul și operațiunile sunt auditate fără conținutul actului.
- **Superseded answer:** 2026-11-30 — Răspunsul anterior rămâne ca istoric. Aprobarea curentă retrage integral colectarea fotografiilor. [D-042](decisions/gdpr-documente.md#d-042--verificarea-fizică-a-identității-și-a-documentelor).
- **Confirmed:** 2026-11-19

## Q-020 · Cum validăm compatibilitatea cu AWS RDS și pg 9?
- **Status:** open
- **Blocks:** Adoptarea unei versiuni publicate de pg 9 cu suport Prisma.
- **Who answers:** Responsabilul proiectului confirmă disponibilitatea mediului de staging și momentul validării.
- **Proposed answer:** Pe RDS, verifică readiness, starea migrărilor și citirile tranzacționale cu rolurile distincte, CA AWS și `sslmode=verify-full`. Verifică respingerea unui CA greșit. Pentru pg 9, repetă suita PostgreSQL cu versiuni Prisma compatibile când sunt disponibile.
- **Answer:** Pe RDS PostgreSQL s-au validat migrările, readiness și citirile. Proba Primary a negociat TLS 1.3 cu CA AWS și `sslmode=verify-full` și a respins un CA greșit. Verificarea pentru pg 9 așteaptă o versiune publicată și compatibilă cu Prisma.


## Q-021 · Ce stocare temporară și ce retenție aprobă asociația pentru acte reale?
- **Status:** answered
- **Who answers:** Asociația și responsabilul proiectului.
- **Answer:** 2026-11-30 — Neaplicabilă. Asociația verifică fizic identitatea și vârsta, iar aplicația păstrează confirmarea administrativă.
- **Recorded as:** D-042.

## Q-022 · Ce șabloane, surse și semnatari aprobă asociația pentru emiterea oficială?
- **Status:** open
- **Blocks:** Activarea emiterii oficiale.
- **Who answers:** Asociația și responsabilul proiectului.
- **Answer:** 2026-11-30 — Aprobarea de către Manu Roxana a modelelor prezentate, a surselor, seriei VT începând cu VT-0001 și a semnării fizice a fost comunicată de responsabilul proiectului. Responsabilul a confirmat și verificarea și aprobarea exemplarelor PDF realizate anterior. Pentru activare rămân asocierea exemplarelor aprobate cu versiunea și digestul configurației de emitere, comparația cu rezultatul instalat și probele pentru câmpurile legale, emitere și contractele care acoperă mai multe evenimente.
- **Recorded as:** [D-043](decisions/gdpr-documente.md#d-043--emitere-oficială-vt-și-semnare-fizică).

## Q-023 · Ce dovezi produc conturile, transferurile și restaurarea din staging?
- **Status:** open
- **Blocks:** Activarea cu date reale și documentarea finală a fluxurilor furnizorilor.
- **Who answers:** Asociația și responsabilul proiectului, prin verificarea conturilor instalate.
- **Proposed answer:** Verificăm contractele și accesul organizațional, inclusiv tipul contului pentru cererile GDPR, mecanismele de transfer, regiunea și setările efective, copierea registrului de ștergeri și restaurarea izolată.
- **Recorded as:** [Criteriile de activare](../privacy/GDPR.md#verificări-obligatorii-înainte-de-activarea-cu-date-reale).
