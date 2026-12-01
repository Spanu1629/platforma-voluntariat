# Contracts — VolunTrack

<!-- graffino-agentic:begin v1 -->
> Promises across a boundary. **Provided:** this repo owns the contract; the text
> lives here only. **Consumed:** a link to the provider's entry plus the fields this
> repo relies on. **External:** what we rely on from a third-party service.
> Changing a provided contract is a PROPOSAL (AGENTS.md → The gate) and the plan
> lists the consumers' files too. Status: `approved` · `proposed` · `superseded-by`.
<!-- graffino-agentic:end -->

## Index
- C-001 · Readiness-ul backendului · provided
- C-002 · API de identitate și acces · provided · _superseded-by C-004_
- C-004 · API de identitate și acces · provided
- C-005 · API de planificare, disponibilitate și integrarea eligibilității · provided
- C-006 · API de participare, repartizare și listă de așteptare · provided
- C-007 · API de prezență, QR și pontaj · provided
- C-008 · API de verificare a identității și documente de voluntariat · provided
- C-009 · API și retenție GDPR · provided
- C-010 · API pentru mesaje, anunțuri și notificări · provided
- C-011 · API de raportare operațională · provided
- C-012 · API administrativ și competențe declarate · provided
- C-014 · Proiecțiile de citire pentru frontend · provided
- C-003 · Livrarea tranzacțională prin Resend · external

### [Imagini editoriale](contracts/imagini-editoriale.md)
- C-013 · API pentru imagini editoriale · provided

---

## Provided

## C-001 · Readiness-ul backendului
- **Status:** approved
- **Confirmed:** 2026-11-19
- **Interface:** `GET /health/ready` în serviciul NestJS.
- **Guarantee:** Rulează prin Prisma o interogare PostgreSQL cu timp limitat, folosind rolul aplicației. Răspunde cu HTTP 200 la succes și HTTP 503 dacă interogarea eșuează. Răspunsul de eroare este generic și nu expune detalii de conexiune.
- **Consumers:** [Healthcheck Compose](../../compose.yaml), [verificări de integrare](../../backend/test/run-integration.sh) și [GitHub Actions](../../.github/workflows/backend-ci.yml).
- **Evidence:** Aprobarea planului final pentru fundația backend VolunTrack.

## C-002 · API de identitate și acces
- **Status:** superseded-by C-004
- **Interface:** HTTP JSON sub `/identity`. Schema OpenAPI generată de backend este disponibilă la `GET /openapi.json`.
- **Guarantee:** `GET /identity/csrf` emite un token și cookie-ul CSRF host-only. Cererile care modifică starea folosesc aceeași origine HTTPS configurată, cookie-ul și headerul `X-CSRF-Token`. `POST /identity/login` emite cookie-ul de sesiune host-only, Secure, HttpOnly și SameSite=Lax. Profilul autenticat reprezintă propriul cont. Coordonatorul își poate furniza numele și prenumele pentru emiterea oficială. Verificarea adresei și aprobarea voluntarului sunt stări distincte. Aprobarea, delegarea și administrarea se autorizează server-side în organizația utilizatorului.
- **Links:** Linkurile din email folosesc fragmentul URL pentru token. Deschiderea prin GET păstrează tokenul valid. Clientul trimite tokenul în corpul JSON la POST pe aceeași cale, cu parola nouă la resetare sau activare. Răspunsurile de succes la confirmare au cod 204. Solicitările de email și înregistrare răspund generic cu 202 pentru intrări valide.
- **Consumers:** [Teste HTTP sintetice](../../backend/test/identity.integration.test.js). Clientul de produs va folosi schema OpenAPI.
- **Evidence:** [Planul de identitate](plans/identitate-si-acces.md) și D-020–D-028.

## C-004 · API de identitate și acces
- **Status:** approved
- **Interface:** HTTP JSON sub `/identity`. Schema OpenAPI generată este disponibilă la `GET /openapi.json`.
- **Guarantee:** `GET /identity/csrf` emite un token și cookie-ul CSRF host-only. Cererile care modifică starea folosesc aceeași origine HTTPS configurată, cookie-ul și headerul `X-CSRF-Token`. `POST /identity/login` emite cookie-ul de sesiune host-only, Secure, HttpOnly și SameSite=Lax. Profilul autenticat reprezintă propriul cont. Coordonatorul își poate furniza numele și prenumele pentru emiterea oficială. Aprobarea, delegarea și administrarea se autorizează server-side în organizația utilizatorului.
- **Registration:** `POST /identity/register` primește `email`, `privacyVersion` și opțional `locale` (implicit `ro`). Versiunea vine din C-009. O versiune lipsă primește 400, una depășită primește 409. Crearea contului, confirmarea versiunii și provocarea de email sunt atomice. Conturile anterioare nu primesc o confirmare retroactivă. Creează voluntarul în așteptare fără hash de parolă. Solicitările valide de înregistrare și de email răspund generic cu HTTP 202.
- **Links:** Tokenul se află în fragmentul URL, iar deschiderea prin GET îl păstrează disponibil. Clientul trimite `token` și `password` în corpul JSON la POST pe aceeași cale pentru verificarea voluntarului, resetare și activarea personalului. Verificarea voluntarului stabilește parola inițială și consumă tokenul în aceeași tranzacție cu activarea. Aprobarea voluntarului este separată. Confirmările reușite răspund cu HTTP 204.
- **Logout:** `POST /identity/logout` necesită aceeași dovadă CSRF. Sesiunea este opțională. Dacă sesiunea indicată există, backendul o revocă, iar răspunsul HTTP 204 expiră cookie-ul de sesiune, inclusiv când sesiunea lipsește, a expirat sau a fost deja revocată. Originea sau dovada CSRF invalidă primește HTTP 403.
- **Link inspection and session:** `POST /identity/link/status` primește `token` și `purpose` (`VERIFY_EMAIL`, `RESET_PASSWORD`, `ACTIVATE_STAFF`), cere CSRF și întoarce `status` (`valid`, `used`, `expired`, `invalid`). Verificarea nu consumă tokenul. POST-ul care aplică schimbarea verifică din nou și consumă tokenul atomic. `POST /identity/login` acceptă `rememberMe` boolean, implicit `false`. Numai `true` emite cookie persistent. Limitele și revocarea pe server se aplică ambelor variante.
- **Consumers:** [Teste HTTP sintetice](../../backend/test/identity.integration.test.js) și [proba manuală locală](../../README.md#testare-locală-cu-resend). Clientul de produs va folosi schema OpenAPI.
- **Evidence:** [Planul de identitate](plans/identitate-si-acces.md), D-020–D-030 și aprobarea remedierilor din [PR #3](https://github.com/Spanu1629/platforma-voluntariat/pull/3).

## C-005 · API de planificare, disponibilitate și integrarea eligibilității
- **Status:** approved
- **Confirmed:** 2026-11-30
- **Interface:** REST JSON cu OpenAPI la `GET /openapi.json`. `GET /events` și `GET /events/:eventId` afișează catalogul și detaliul public. `/planning/events` și `/planning/roles` acoperă administrarea autentificată a evenimentelor și catalogul rolurilor, cu publicare, atribuiri, locații, ture și poziții.
- **Availability:** `GET /eligibility/availability` citește disponibilitatea proprie. `PUT /eligibility/availability` înlocuiește atomic `weekly` și `exceptions`. Ziua săptămânii este 1–7, luni–duminică. Intervalele au capăt exclusiv, în minute locale de la 0 la 1440. O excepție cu lista goală marchează ziua ca indisponibilă. O dată absentă folosește recurența săptămânală.
- **Access:** Citirile publice expun titlul, descrierea, locațiile turelor, momentele UTC și rolurile cu capacitate pozitivă. Operațiile private folosesc sesiunea și protecția CSRF din C-004, autorizate în organizație și pe eveniment. `PUT /eligibility/training-permissions/:coordinatorId` permite administratorului să acorde sau să retragă permisiunea distinctă.
- **Integration:** Serviciul de instruiri primește cititorul stărilor de participare din backend, în aceeași tranzacție cu autorizarea. Modulul de înscrieri furnizează programul organizațional și verifică eligibilitatea finală prin `requireForConfirmation` în tranzacția care rezervă locul. Adaptorul de participare furnizează starea reală, inclusiv rezervările și termenele legăturilor. Primește schimbarea de capacitate în tranzacția de editare. Serializează modificările concurente ale programului, rezervărilor și accesului. Rezultatul verificării fizice vine din D-042. Evenimentele de reevaluare scrise atomic indică subiectul și cauza, pentru procesarea persistentă și notificări în modulul de înscrieri.
- **Consumers:** [Teste HTTP de planificare](../../backend/test/planning.integration.test.js) și [teste de eligibilitate și instruiri](../../backend/test/eligibility.integration.test.js). Frontendul va consuma OpenAPI, iar înscrierile vor consuma serviciile interne.
- **Evidence:** D-032–D-035 și planul complet de Eligibilitate și planificare aprobat la 26.11.2026.

## C-006 · API de participare, repartizare și listă de așteptare
- **Status:** approved
- **Interface:** REST JSON sub `/participation` cu schema OpenAPI la `GET /openapi.json`. Voluntarul folosește `GET /participation/me`, iar coordonatorul atribuit poate citi solicitările din eveniment. Scrierile folosesc sesiunea și CSRF din C-004. Starea și rezervările respectă D-014, D-036 și D-037.
- **Guarantee:** Voluntarul aprobat deschide și retrage propria solicitare, răspunde la propuneri sau oferte, poate reintra în FIFO și poate retrage repartizări în termen. Coordonatorul atribuit propune poziția, gestionează excepțiile și poate anula o tură viitoare cu motiv. Răspunsul public al catalogului rămâne în C-005.
- **Updates:** `GET /participation/updates` livrează semnale SSE autentificate după commit. La conectare și reconectare clientul recitește starea prin REST. Termenele și starea rămân în PostgreSQL.
- **Closure:** Închiderea contului închide solicitarea, retrage pozițiile active viitoare, eliberează rezervările și programează FIFO în aceeași tranzacție. Programul și pontajul istoric urmează C-007 și C-009.
- **Training:** Operațiile sub `/eligibility/volunteers/:volunteerId/trainings` aplică permisiunea distinctă și verifică o legătură de participare activă în aceeași tranzacție cu scrierea.
- **Conflicts:** Propunerea incompatibilă întoarce HTTP 409 cu un `code` stabil și, pentru eligibilitate, `issues`. Codurile disting o tură anulată sau începută, un interval nevalid, poziție închisă, disponibilitate, verificarea identității, conflict de program și capacitate.
- **Consumers:** [Teste HTTP și PostgreSQL](../../backend/test/participation.integration.test.js). Frontendul va consuma OpenAPI și va reîncărca starea după un semnal.
- **Evidence:** Planul aprobat pentru Înscrieri, repartizare și listă de așteptare și D-036–D-037.

## C-007 · API de prezență, QR și pontaj
- **Status:** approved
- **Interface:** REST JSON sub `/attendance`, documentat în `GET /openapi.json`. Coordonatorul atribuit configurează politica evenimentului, citește QR-ul pe tură, confirmă documentele și prezența la locație și corectează justificat pontajul. Voluntarul scanează pentru repartizarea proprie confirmată, marchează pauzele și citește propriul pontaj. Scrierile folosesc sesiunea și CSRF din C-004.
- **Guarantee:** Scanările și formarea intervalelor respectă D-038. O cheie de operație retransmisă cu aceeași cerere întoarce rezultatul original. Se calculează separat orele validate după D-039. Reviziile motivate păstrează scanările inițiale. PostgreSQL păstrează joburile de neprezentare și finalizare.
- **Documents:** Coordonatorul confirmă fizic actele administrative. C-009 acoperă înregistrarea încetării contractului și retenția. Pentru minori, participarea efectivă și check-in-ul cer confirmările aplicabile.
- **Updates:** `GET /attendance/updates` livrează semnale autentificate după commit. La conectare și reconectare clientul recitește REST. Datele despre documente și QR-ul brut nu apar în semnale.
- **Read model:** `GET /attendance/schedule` și `/attendance/events/:eventId/live` separă `shiftStatus`, `presenceStatus` și `presenceConfirmed`. Proiecția provine din intervalele de prezență persistate și păstrează distinctă starea pontajului.
- **Consumers:** [Teste HTTP și PostgreSQL](../../backend/test/attendance.integration.test.js), C-006 pentru confirmarea și închiderea repartizării și clientul care va consuma OpenAPI.
- **Evidence:** D-038, D-039 și aprobarea planului Prezență, QR și pontaj la 29.11.2026.

## C-008 · API de verificare a identității și documente de voluntariat
- **Status:** approved
- **Confirmed:** 2026-11-30
- **Interface:** API privat sub `/documents`, OpenAPI, sesiune și dovadă CSRF din C-004. Voluntarul deschide o solicitare cu `POST /documents/identity/events/:eventId/requests` și citește starea la `GET /documents/identity/me`. Administratorul desemnează verificatorul prin `PUT /documents/identity/requests/:id/assignment`; coordonatorul desemnat obține revizia din `GET /documents/identity/requests/:id` și trimite `result` și `profileRevision` la `PUT /documents/identity/requests/:id/decision`. Participarea deschisă sau prezența documentată permite reverificarea, inclusiv după încheierea evenimentului. Publicarea rezultatului, auditul și reevaluarea sunt atomice.
- **Issuance:** Coordonatorul atribuit ori administratorul emite, anulează și reemite. Pentru emitere oficială inițiată de administrator, `coordinatorId` desemnează un coordonator activ atribuit. Backendul fixează modul și seria, iar `documentNumber` afișează de exemplu `VT-0001`. Reluarea unei chei păstrează emiterea din același mod și aceleași surse; sursa corectată cere anulare și reemitere. PDF-urile oficiale folosesc profilul verificat, contul coordonatorului, evidența contractului și orele validate. Marcajul `legacyOfficial` indică emiterile istorice pentru care asociația eliberează originalul din evidența proprie. Arhiva pentru conturi închise urmează C-009.
- **Consumers:** [Teste Documente](../../backend/test/documents.integration.test.js), [teste PDF oficial](../../backend/test/official-documents.integration.test.js), eligibilitate, participare, prezență și viitorul client web.
- **Evidence:** D-042, D-043 și planul consolidat aprobat.

## C-009 · API și retenție GDPR
- **Status:** approved
- **Interface:** `GET /privacy/policy?locale=ro|en` este public, cu răspunsul `version`, `locale`, `notice` și `minors`. Clientul afișează documentul și trimite versiunea după luarea la cunoștință în C-004. `DELETE /identity/account` revocă accesul, șterge sesiunea și programează ștergerea. Administratorul folosește `PUT /privacy/accounts/:accountId/closure` cu o referință de dosar după verificarea cererii primite de asociație. Operațiile private folosesc sesiune, domeniu de acces, dovadă CSRF la scriere și `Cache-Control: no-store`.
- **Records:** `PUT /privacy/events/:eventId/volunteers/:volunteerId/contract-retention` consemnează `endedOn` (`YYYY-MM-DD`) prin coordonator atribuit sau administrator. Administratorul poate stabili sau elibera `hold` cu `retainThrough` și referință juridică. Sub `/privacy/events/:eventId/archive` administratorul listează, citește și actualizează retenția. Coordonatorul atribuit poate accesa PDF-urile oficiale arhivate din evenimentul său. Datele separate ale pilotului urmează D-006 și D-044.
- **Approval notices:** Notificările de aprobare se șterg la închiderea contului și expiră după 90 de zile. Restaurarea izolează livrările de aprobare încă în așteptare împreună cu celelalte livrări.
- **Consumers:** [Teste GDPR](../../backend/test/privacy-retention.integration.test.js), C-004, C-006–C-008, clientul web viitor și C-010 pentru ștergerea mesajelor și a notificărilor.
- **Evidence:** D-044 și D-045.

## C-010 · API pentru mesaje, anunțuri și notificări
- **Status:** approved
- **Interface:** REST JSON sub `/messaging`, descris în `GET /openapi.json`. Scrierile folosesc sesiunea și CSRF din C-004. Citirile sunt private, cu `Cache-Control: no-store`. Paginile au cel mult 50 de elemente.
- **Threads:** `POST /messaging/events/:eventId/threads` deschide firul sau îl creează în condițiile D-046. Personalul indică `volunteerId`; voluntarul deschide propriul fir. `GET /messaging/threads` listează firele accesibile cu cursor `after`. `GET /messaging/threads/:id/messages` folosește `before` și întoarce mesajele paginii în ordine cronologică, cu `seen`. Identificatorul mesajului este un șir numeric. `POST` pe aceeași cale primește `operationId` și `text`. `PUT /messaging/threads/:id/read` primește `through`, un ID al unui mesaj afișat din fir. Citirea REST fără această scriere nu confirmă citirea.
- **Announcements:** `POST /messaging/announcements` primește `operationId`, `audiences`, `text`, `eventId` pentru grupurile de eveniment și fie `title`, fie `template` (`EVENT_INFO` sau `SCHEDULE_UPDATE`). Audiențele de eveniment sunt `CONFIRMED`, `OFFERED` și `WAITLIST` (inclusiv suspendată). Administratorul poate folosi `ORGANIZATION` pentru voluntarii activi și aprobați. O reluare cu aceeași cheie și același conținut întoarce aceeași publicare și același număr de destinatari. `GET /messaging/inbox` listează notificările proprii, iar `PUT /messaging/inbox/:id/read` marchează citirea.
- **Delivery:** `GET /messaging/announcements/:id/deliveries` arată stările în domeniul autorizat. Administratorul gestionează publicările cu audiență organizațională. `PUT /messaging/announcements/:id/deliveries/:recipientId/review` înregistrează `SENT` sau `NOT_SENT` și o referință după verificarea manuală a unei livrări `REVIEW`. Operația consemnează rezultatul. `SENT` confirmă acceptarea la trimitere sau confirmarea manuală, în funcție de sursă.
- **SSE and retention:** `GET /messaging/updates` semnalează date comise prin identificatori. La `ready`, `refresh` sau reconectare, clientul recitește starea prin REST. Mesajele expiră la 12 luni calendaristice de la încheierea efectivă a evenimentului, notificările la 90 de zile. C-009 guvernează ștergerea datelor unui cont și restaurarea.
- **Account approval:** Inboxul include `kind: ACCOUNT_APPROVED` cu `announcementId: null`. Notificarea și înscrierea emailului în coadă sunt atomice cu aprobarea. SSE semnalează recitirea profilului propriu și a resurselor administrative autorizate. Crearea firelor și trimiterea mesajelor verifică pe server aprobarea curentă.
- **Consumers:** [Teste HTTP și PostgreSQL](../../backend/test/messaging.integration.test.js), workerul de email C-003 și clientul web viitor.
- **Evidence:** D-046, D-047 și [planul aprobat, adaptat după GDPR](plans/mesaje-anunturi-notificari.md).

## C-011 · API de raportare operațională
- **Status:** approved
- **Confirmed:** 2026-11-30
- **Interface:** `GET /reporting/summary?from=YYYY-MM-DD&to=YYYY-MM-DD`, cu `eventId` opțional pentru administrator și obligatoriu pentru coordonator. `demonstration` este implicit `false`. Răspunsul este JSON privat, `Cache-Control: no-store`. Autorizarea folosește C-004 și atribuirea curentă în eveniment.
- **Guarantee:** Perioada include ambele zile în `Europe/Bucharest`. Răspunsul întoarce perioada, domeniul și `activeVolunteers`, `validatedMilliseconds`, `noShows`, `repeatNoShowVolunteers`, `noShowThreshold` și `noShowLookbackDays`. Recurența poate folosi zile anterioare datei de început, cu fereastra încheiată la data de final. Rezultatul folosește evidența operațională disponibilă și separă evenimentele demonstrative conform D-048.
- **Consumers:** [Teste HTTP și PostgreSQL](../../backend/test/reporting.integration.test.js) și clientul OpenAPI.
- **Evidence:** D-048 și planul consolidat aprobat.

## C-012 · API administrativ și competențe declarate
- **Status:** approved
- **Interface:** Rutele private `/administration/policy` (GET, PATCH), `/administration/roles` (GET, POST), `/administration/roles/:id` (PATCH, DELETE), `/administration/coordinators`, `/administration/volunteers`, `/administration/volunteers/:id` și `/administration/volunteers/:id/trainings` folosesc C-004. Scrierile cer dovadă CSRF. Listele de persoane și instruiri acceptă `after` și `limit` de cel mult 50 și întorc `items` și `next`.
- **Policy and roles:** Administratorul actualizează câmpurile aprobate în D-049. Politica de pauză incompatibilă cu o tură publicată activă primește 409. DELETE retrage rolul din selecțiile noi și răspunde cu 204. Rolurile deja asociate își păstrează relațiile, iar rolurile protejate sau folosite au restricțiile D-049.
- **Access:** Coordonatorul transmite `eventId` și are nevoie de legătură activă cu voluntarul și delegarea aplicabilă. GET și PUT la `/identity/profile/skills` citesc și înlocuiesc lista proprie de până la 20 de competențe, fiecare cu maximum 80 de caractere. Competențele nu influențează eligibilitatea.
- **Contact:** Listele și detaliile administrative de voluntari acceptă `includeEmail=1` pentru accesul deja autorizat. Forma implicită rămâne disponibilă. Coordonatorul trebuie să aibă legătura și delegarea aplicabile.
- **Consumers:** [Teste HTTP și PostgreSQL](../../backend/test/administration.integration.test.js) și clientul OpenAPI.
- **Evidence:** D-049 și planul consolidat aprobat.

## C-014 · Proiecțiile de citire pentru frontend
- **Status:** approved
- **Interface:** `GET /events/catalog` și `/events/catalog/:eventId` publică disponibilitatea pe eveniment, tură și rol, fără conturi sau alocări nominale. Locurile confirmate și ofertele active se scad din capacitatea turei viitoare. `GET /participation/program` și `/attendance/schedule` furnizează etichete și acțiuni curente pentru contul propriu. `GET /eligibility/trainings/me` listează instruirile proprii.
- **Staff:** `GET /participation/events/:eventId/roster` și `/attendance/events/:eventId/live` expun nume și stări numai coordonatorului atribuit. `GET /identity/permissions` furnizează drepturile proprii. `GET /messaging/announcements` listează publicările pe care le poate revizui personalul. `GET /privacy/events/:eventId/archive/references` conține identificatorii și numerele PDF-urilor oficiale descărcabile în domeniul autorizat.
- **Guarantee:** Proiecțiile documentate în OpenAPI păstrează formele răspunsurilor vechi. Backendul reverifică drepturile, eligibilitatea și starea la fiecare scriere. Clientul servește solicitările sub `/api` pe aceeași origine HTTPS, cu cookie-urile C-004 și token CSRF în memorie.
- **Synchronization:** Clientul partajează conexiunile SSE pe rută și recitește proiecțiile autorizate la conectare, reconectare și semnale relevante. Rolul contului vine din profil. Responsabilitatea de organizator vine din delegare în contextul evenimentului. Profilurile incomplete folosesc emailul numai acolo unde destinatarul are acces la acesta.
- **Consumers:** [Frontend](../../frontend/src), [teste Playwright](../../frontend/tests), [testul proiecției catalogului](../../backend/test/planning.integration.test.js).
- **Evidence:** D-052 și punctul 2 al planului frontend aprobat în 2026-11-30.

## Consumed
No provider interfaces have been identified.

## External
## C-003 · Livrarea tranzacțională prin Resend
- **Status:** approved
- **Interface:** Resend `POST https://api.resend.com/emails` prin HTTPS, cu autentificare Bearer, expeditor verificat și header `Idempotency-Key`.
- **Guarantee:** Reluările unui job folosesc aceeași cheie și același link. Backend-ul se bazează pe fereastra de 24 de ore documentată de furnizor și oprește reluarea când linkul expiră. Un rezultat ambiguu rămas după termenul linkului trece în starea `REVIEW`. Aplicația aplică separat consumul unic al acțiunii în PostgreSQL.
- **Approval:** Aprobarea folosește o notificare și un job unic per cont, cu aceeași cheie `Idempotency-Key` pentru toate încercările, rezervarea cotei `resend_identity` înaintea apelului și termen de 23 de ore. Adresele rezervate ale conturilor generate în Staging primesc notificarea în aplicație.
- **Consumers:** [Adaptor și worker](../../backend/src/identity/identity-mail.ts).
- **Evidence:** D-028, [API Resend](https://resend.com/docs/api-reference/emails/send-email) și [cheile de idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys).
