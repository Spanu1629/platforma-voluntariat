# Patterns — VolunTrack

<!-- graffino-agentic:begin v1 -->
> How we build things here. Copy only `approved` entries. `candidate` = seen once or
> not yet confirmed; agents add these freely. Promotion needs the user's OK.
<!-- graffino-agentic:end -->

## Index
- PATTERN-001 · Revizuirea locală a unei machete aprobate · candidate
- PATTERN-002 · Dezvăluirea imaginii o singură dată la intrarea în viewport · candidate
- PATTERN-003 · Panou de filtre pliabil cu focus gestionat · candidate
- PATTERN-004 · Ceas controlat pentru stările temporizate ale machetelor · candidate
- PATTERN-005 · Proiect Compose temporar pentru testele de integrare · candidate
- PATTERN-006 · Scroll nativ pentru listele de carduri pe mobil · candidate
- PATTERN-007 · Job tranzacțional cu idempotency și termen de reluare · candidate
- PATTERN-008 · Probă manuală cu furnizor extern în Compose · candidate
- PATTERN-009 · Reevaluare înregistrată odată cu schimbarea condițiilor de eligibilitate · candidate
- PATTERN-010 · Citiri relaționale secvențiale în tranzacții Prisma · candidate
- PATTERN-011 · Blocarea contului în organizație înaintea evenimentului · candidate
- PATTERN-012 · Job PostgreSQL confirmat în tranzacția efectelor · candidate
- PATTERN-013 · Corecții versionate peste scanări păstrate · candidate
- PATTERN-014 · Publicarea rezultatului după eliminarea unui obiect temporar · candidate
- PATTERN-015 · Conservarea tranzacțională a evidenței la ștergerea unui cont · candidate
- PATTERN-016 · Confirmarea citirii printr-un cursor monoton · candidate
- PATTERN-017 · Rezervarea durabilă a imaginilor din stocarea de obiecte · candidate
- PATTERN-018 · Serializarea politicii cu validarea planificării · candidate
- PATTERN-019 · Surse vizuale comune pentru machete și aplicație · candidate
- PATTERN-020 · Rezervarea cotelor partajate înaintea apelului la furnizor · candidate
- PATTERN-021 · Runde demonstrative ancorate în ceasul PostgreSQL · candidate
- PATTERN-022 · Marcaj persistent după publicarea unui memento operațional · candidate

---

## PATTERN-001 · Revizuirea locală a unei machete aprobate
- **Status:** candidate
- **How:** Păstrează macheta aprobată și capturile ei. Creează un draft separat cu același DS-ID și folosește capturi la aceleași viewport-uri și în aceleași teme pentru comparația înainte și după.
- **Example:** [Revizuirea DS-003 și DS-004](../design/screens/review/2026-11-19/comparatie.html).

## PATTERN-002 · Dezvăluirea imaginii o singură dată la intrarea în viewport
- **Status:** candidate
- **How:** Observă cadrul cu `IntersectionObserver` și oprește observarea la prima intrare. Retrage masca printr-o transformare CSS și păstrează imaginea fixă în cadru. Afișează direct imaginea când mișcarea este redusă.
- **Example:** [Revizia DS-003](../design/mocks/archive/pre-mobile-carousels/DS-003.html) și [revizia DS-004](../design/mocks/archive/pre-mobile-carousels/DS-004.html).

## PATTERN-003 · Panou de filtre pliabil cu focus gestionat
- **Status:** candidate
- **How:** Folosește un buton cu `aria-expanded` și `aria-controls`. La închidere, mută focusul din panou înapoi pe buton și scoate imediat controalele din navigare cu `inert`, în timp ce panoul se restrânge.
- **Example:** [Filtrele din revizia DS-003](../design/mocks/archive/pre-mobile-carousels/DS-003.html).

## PATTERN-004 · Ceas controlat pentru stările temporizate ale machetelor
- **Status:** candidate
- **How:** Fixează ora în fiecare scenariu fictiv și oferă un control de avansare în zona de revizuire. Folosește același ceas pentru termene, intervalele de prezență și pauze, astfel încât verificarea vizuală și cea de interacțiune să fie repetabile.
- **Example:** [Programul și scenariile DS-005](../design/mocks/archive/pre-mobile-carousels/DS-005.html).

## PATTERN-005 · Proiect Compose temporar pentru testele de integrare
- **Status:** candidate
- **How:** Pornește serviciile într-un proiect Compose cu nume unic, credențiale temporare și volum propriu. Rulează migrările și testele cu date sintetice în acel proiect și elimină la final doar containerele și volumul lui.
- **Example:** [Verificările fundației backend](../../backend/test/run-integration.sh).

## PATTERN-006 · Scroll nativ pentru listele de carduri pe mobil
- **Status:** candidate
- **How:** Folosește lista semantică existentă drept zonă de scroll-snap. Leagă butoanele de listă, sincronizează indicatorul cu poziția aliniată și adu în vedere cardul al cărui control primește focus. Folosește aceeași listă în layoutul de tabletă și desktop.
- **Example:** [Stilurile caruselului](../design/mocks/carousel.css) și [navigarea comună celor trei drafturi](../design/mocks/carousel.js).

## PATTERN-007 · Job tranzacțional cu idempotency și termen de reluare
- **Status:** candidate
- **How:** Scrie jobul în tranzacția care creează acțiunea, revendică-l pentru un interval limitat și reutilizează cheia stabilă la fiecare încercare. Oprește reluarea la expirarea acțiunii și urmărește separat rezultatele ambigue. Verifică restartul cu un transport simulat.
- **Example:** [Workerul de email](../../backend/src/identity/identity-mail.ts) și [testele de identitate](../../backend/test/identity.integration.test.js).

## PATTERN-008 · Probă manuală cu furnizor extern în Compose
- **Status:** candidate
- **How:** Activează integrarea printr-un fișier Compose explicit, într-un proiect cu volum propriu. Transmite credențialele dintr-un fișier local ignorat de Git, doar serviciului care apelează furnizorul. Validează configurația cu valori fictive și folosește transportul simulat în suita automată.
- **Example:** [Configurația probei locale Resend](../../compose.resend.local.yaml).

## PATTERN-009 · Reevaluare înregistrată odată cu schimbarea condițiilor de eligibilitate
- **Status:** candidate
- **How:** Înregistrează în aceeași tranzacție cu modificarea eligibilității și auditul identificatorul subiectului și cauza reevaluării. Consumatorul poate reciti condițiile înainte de efectele asupra repartizărilor viitoare și poate trimite notificările prin joburile persistente. Păstrează datele personale în evidențele autorizate, fără a le copia în înregistrarea de reevaluare.
- **Example:** [Invalidarea verificării din profil](../../backend/src/identity/identity.service.ts), [anularea instruirii](../../backend/src/eligibility/training.service.ts) și [schimbările din planificare](../../backend/src/planning/planning.service.ts).

## PATTERN-010 · Citiri relaționale secvențiale în tranzacții Prisma
- **Status:** candidate
- **How:** Așteaptă pe rând citirile care folosesc aceeași conexiune tranzacțională. Pentru o colecție de părinți, citește fiecare tip de relație în lot și grupează rezultatele după cheia părintelui. Testează atât suprapunerea comenzilor pe conexiune, cât și numărul de comenzi pentru mai mulți părinți.
- **Example:** [Citirea planului și verificarea publicării](../../backend/src/planning/planning.service.ts), [testele de integrare](../../backend/test/planning.integration.test.js).

## PATTERN-011 · Blocarea contului în organizație înaintea evenimentului
- **Status:** candidate
- **How:** Când două operații au nevoie de aceleași blocări pe cont și eveniment, ia blocările în aceeași ordine. Folosește filtrul de organizație și rol în interogarea care blochează contul țintă. În testul PostgreSQL, ține blocarea contului și verifică dacă operația care așteaptă încă lasă disponibilă blocarea evenimentului.
- **Example:** [Atribuirea coordonatorului](../../backend/src/planning/planning.service.ts) și [testul ordinii de blocare](../../backend/test/planning.integration.test.js).

## PATTERN-012 · Job PostgreSQL confirmat în tranzacția efectelor
- **Status:** candidate
- **How:** Recitește scadența sub aceeași blocare care serializează schimbarea de stare. Aplică efectele și confirmă sau reprogramează jobul în aceeași tranzacție. La întrerupere, workerul poate prelua jobul rămas scadent.
- **Example:** [Joburile de participare](../../backend/src/participation/participation-jobs.ts) și [testele PostgreSQL](../../backend/test/participation.integration.test.js).

## PATTERN-013 · Corecții versionate peste scanări păstrate
- **Status:** candidate
- **How:** Păstrează momentele înregistrate de scanări. Scrie intervalele corectate, autorul, motivul și rezultatul recalculării într-o revizie nouă. Actualizează starea pontajului în aceeași tranzacție, sub blocarea care protejează cumulul zilnic.
- **Example:** [Corecția pontajului](../../backend/src/attendance/attendance.service.ts) și [testele de integrare](../../backend/test/attendance.integration.test.js).

## PATTERN-014 · Publicarea rezultatului după eliminarea unui obiect temporar
- **Status:** candidate
- **How:** Revocă accesul și fixează o sarcină de ștergere în tranzacția care consemnează decizia. Execută ștergerea idempotentă în afara tranzacției. Recitește revizia și confirmă rezultatul numai după verificarea eliminării.
- **Example:** [Migrarea istorică a fluxului foto](../../backend/prisma/migrations/20261130000000_documents/migration.sql). Fluxul foto a fost retras prin D-042.

## PATTERN-015 · Conservarea tranzacțională a evidenței la ștergerea unui cont
- **Status:** candidate
- **How:** Sub blocarea contului și a evenimentelor, copiază în arhivă numai evidența care trebuie păstrată potrivit scopului documentat, șterge graful activ și înregistrează ștergerea pentru reaplicare după o restaurare izolată. Reia operația numai pe baza stării persistente.
- **Example:** [Migrarea de protecție a datelor](../../backend/prisma/migrations/20261130010000_gdpr_documents/migration.sql).

## PATTERN-016 · Confirmarea citirii printr-un cursor monoton
- **Status:** candidate
- **How:** În firul autorizat, confirmă explicit ID-ul unui mesaj din pagina afișată și avansează cursorul destinatarului numai când noul ID este mai mare. Păstrează confirmarea independent de contul coordonatorului care a deschis firul.
- **Example:** [Serviciul conversațiilor](../../backend/src/messaging/conversations.service.ts).

## PATTERN-017 · Rezervarea durabilă a imaginilor din stocarea de obiecte
- **Status:** candidate
- **How:** Rezervă cheia și octeții în PostgreSQL înaintea scrierii în bucket. Scrie obiectul în afara tranzacției, apoi reverifică drepturile înainte de a afișa ciorna. La retragere ascunde instantaneu metadatele publice și eliberează cota după ce ștergerea obiectului reușește. Reîncearcă ștergerea de la termenul salvat.
- **Example:** [Serviciul imaginilor](../../backend/src/media/media.service.ts) și [workerul de curățare](../../backend/src/media/media-cleanup.ts).

## PATTERN-018 · Serializarea politicii cu validarea planificării
- **Status:** candidate
- **How:** Obține blocarea partajată a organizației după blocările de cont și eveniment atunci când o operație validează politica de planificare. Editorul politicii obține blocarea exclusivă și citește forma comisă a turelor fără blocări pe evenimente. Scrierile concurente validează astfel o singură versiune a politicii.
- **Example:** [Blocarea configurării](../../backend/src/planning/planning-store.ts).

## PATTERN-019 · Surse vizuale comune pentru machete și aplicație
- **Status:** candidate
- **How:** Importă direct foaia de stil, fonturile și simbolurile din sursa aprobată când macheta și aplicația folosesc aceleași primitive. Păstrează capturile aprobate și probele de implementare în fișiere distincte. Verifică interacțiunile și permisiunile în browser cu API-ul real, iar aspectul la aceleași date sintetice, dimensiuni și teme.
- **Example:** [Stilurile frontend](../../frontend/src/styles.css), [testele vizuale](../../frontend/tests/screens.visual.spec.ts) și [testele cu PostgreSQL](../../frontend/tests/real.spec.ts).

## PATTERN-020 · Rezervarea cotelor partajate înaintea apelului la furnizor
- **Status:** candidate
- **How:** Grupează mediile care consumă același cont extern într-un registru separat. Verifică și rezervă atomic sub plafon înaintea fiecărei încercări. Păstrează efectul rezervării când rezultatul extern rămâne incert. Verifică rolurile, concurența și reluarea cu clienți PostgreSQL diferiți.
- **Example:** [Registrul SQL](../../deploy/sql/provider-quota.sql) și [probele de integrare](../../backend/test/provider-quota.integration.test.js).

## PATTERN-021 · Runde demonstrative ancorate în ceasul PostgreSQL
- **Status:** candidate
- **How:** Calculează ferestrele după ceasul bazei, publică programul printr-o tranzacție, identifică runda din chei deterministe și păstrează intervalele existente la reluare. Începe o rundă nouă când expiră fereastra. Izolează credențialele sintetice în secretele mediului.
- **Example:** [Generatorul de Staging](../../deploy/scripts/staging-demo.cjs) și [testul ferestrelor](../../deploy/scripts/staging-demo.test.cjs).


## PATTERN-022 · Marcaj persistent după publicarea unui memento operațional
- **Status:** candidate
- **How:** Grupează mementourile într-un singur mesaj și măsoară intervalul de la ultima publicare acceptată. Salvează marcajul atomic în directorul persistent al serviciului. Lasă calea alertelor critice independentă și verifică eșecul publicării, restartul și schimbarea conținutului.
- **Example:** [Monitorizarea cotelor](../../deploy/scripts/monitor.sh) și [probele locale](../../deploy/scripts/quota-monitor.test.py).
