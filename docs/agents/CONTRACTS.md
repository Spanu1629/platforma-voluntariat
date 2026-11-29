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
- C-003 · Livrarea tranzacțională prin Resend · external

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
- **Guarantee:** `GET /identity/csrf` emite un token și cookie-ul CSRF host-only. Cererile care modifică starea folosesc aceeași origine HTTPS configurată, cookie-ul și headerul `X-CSRF-Token`. `POST /identity/login` emite cookie-ul de sesiune host-only, Secure, HttpOnly și SameSite=Lax. Profilul autenticat reprezintă propriul cont. Verificarea adresei și aprobarea voluntarului sunt stări distincte. Aprobarea, delegarea și administrarea se autorizează server-side în organizația utilizatorului.
- **Links:** Linkurile din email folosesc fragmentul URL pentru token. Deschiderea prin GET păstrează tokenul valid. Clientul trimite tokenul în corpul JSON la POST pe aceeași cale, cu parola nouă la resetare sau activare. Răspunsurile de succes la confirmare au cod 204. Solicitările de email și înregistrare răspund generic cu 202 pentru intrări valide.
- **Consumers:** [Teste HTTP sintetice](../../backend/test/identity.integration.test.js). Clientul de produs va folosi schema OpenAPI.
- **Evidence:** [Planul de identitate](plans/identitate-si-acces.md) și D-020–D-028.

## C-004 · API de identitate și acces
- **Status:** approved
- **Confirmed:** 2026-11-25
- **Interface:** HTTP JSON sub `/identity`. Schema OpenAPI generată este disponibilă la `GET /openapi.json`.
- **Guarantee:** `GET /identity/csrf` emite un token și cookie-ul CSRF host-only. Cererile care modifică starea folosesc aceeași origine HTTPS configurată, cookie-ul și headerul `X-CSRF-Token`. `POST /identity/login` emite cookie-ul de sesiune host-only, Secure, HttpOnly și SameSite=Lax. Profilul autenticat reprezintă propriul cont. Aprobarea, delegarea și administrarea se autorizează server-side în organizația utilizatorului.
- **Registration:** `POST /identity/register` primește `email` și opțional `locale`. Creează voluntarul în așteptare fără hash de parolă. Solicitările valide de înregistrare și de email răspund generic cu HTTP 202.
- **Links:** Tokenul se află în fragmentul URL, iar deschiderea prin GET îl păstrează disponibil. Clientul trimite `token` și `password` în corpul JSON la POST pe aceeași cale pentru verificarea voluntarului, resetare și activarea personalului. Verificarea voluntarului stabilește parola inițială și consumă tokenul în aceeași tranzacție cu activarea. Aprobarea voluntarului este separată. Confirmările reușite răspund cu HTTP 204.
- **Logout:** `POST /identity/logout` necesită aceeași dovadă CSRF. Sesiunea este opțională. Dacă sesiunea indicată există, backendul o revocă, iar răspunsul HTTP 204 expiră cookie-ul de sesiune, inclusiv când sesiunea lipsește, a expirat sau a fost deja revocată. Originea sau dovada CSRF invalidă primește HTTP 403.
- **Consumers:** [Teste HTTP sintetice](../../backend/test/identity.integration.test.js) și [proba manuală locală](../../README.md#testare-locală-cu-resend). Clientul de produs va folosi schema OpenAPI.
- **Evidence:** [Planul de identitate](plans/identitate-si-acces.md), D-020–D-030 și aprobarea remedierilor din [PR #3](https://github.com/Spanu1629/platforma-voluntariat/pull/3).

## C-005 · API de planificare, disponibilitate și integrarea eligibilității
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Interface:** REST JSON cu OpenAPI la `GET /openapi.json`. `GET /events` și `GET /events/:eventId` afișează catalogul și detaliul public. `/planning/events` și `/planning/roles` acoperă administrarea autentificată a evenimentelor și catalogul rolurilor, cu publicare, atribuiri, locații, ture și poziții.
- **Availability:** `GET /eligibility/availability` citește disponibilitatea proprie. `PUT /eligibility/availability` înlocuiește atomic `weekly` și `exceptions`. Ziua săptămânii este 1–7, luni–duminică. Intervalele au capăt exclusiv, în minute locale de la 0 la 1440. O excepție cu lista goală marchează ziua ca indisponibilă. O dată absentă folosește recurența săptămânală.
- **Access:** Citirile publice expun titlul, descrierea, locațiile turelor, momentele UTC și rolurile cu capacitate pozitivă. Operațiile private folosesc sesiunea și protecția CSRF din C-004, autorizate în organizație și pe eveniment. `PUT /eligibility/training-permissions/:coordinatorId` permite administratorului să acorde sau să retragă permisiunea distinctă.
- **Integration:** Serviciul de instruiri primește cititorul stărilor de participare din backend, în aceeași tranzacție cu autorizarea. Modulul de înscrieri furnizează programul organizațional și verifică eligibilitatea finală prin `requireForConfirmation` în tranzacția care rezervă locul. Adaptorul de participare furnizează starea reală, inclusiv rezervările și termenele legăturilor. Primește schimbarea de capacitate în tranzacția de editare. Serializează modificările concurente ale programului, rezervărilor și accesului. Rezultatul verificării vine din fluxul D-016. Evenimentele de reevaluare scrise atomic indică subiectul și cauza, pentru procesarea persistentă și notificări în modulul de înscrieri.
- **Consumers:** [Teste HTTP de planificare](../../backend/test/planning.integration.test.js) și [teste de eligibilitate și instruiri](../../backend/test/eligibility.integration.test.js). Frontendul va consuma OpenAPI, iar înscrierile vor consuma serviciile interne.
- **Evidence:** D-032–D-035 și planul complet de Eligibilitate și planificare aprobat la 26.11.2026.

## C-006 · API de participare, repartizare și listă de așteptare
- **Status:** approved
- **Confirmed:** 2026-11-28
- **Interface:** REST JSON sub `/participation` cu schema OpenAPI la `GET /openapi.json`. Voluntarul folosește `GET /participation/me`, iar coordonatorul atribuit poate citi solicitările din eveniment. Scrierile folosesc sesiunea și CSRF din C-004. Starea și rezervările respectă D-014, D-036 și D-037.
- **Guarantee:** Voluntarul aprobat deschide și retrage propria solicitare, răspunde la propuneri sau oferte, poate reintra în FIFO și poate retrage repartizări în termen. Coordonatorul atribuit propune poziția, gestionează excepțiile și poate anula o tură viitoare cu motiv. Răspunsul public al catalogului rămâne în C-005.
- **Updates:** `GET /participation/updates` livrează semnale SSE autentificate după commit. La conectare și reconectare clientul recitește starea prin REST. Termenele și starea rămân în PostgreSQL.
- **Training:** Operațiile sub `/eligibility/volunteers/:volunteerId/trainings` aplică permisiunea distinctă și verifică o legătură de participare activă în aceeași tranzacție cu scrierea.
- **Consumers:** [Teste HTTP și PostgreSQL](../../backend/test/participation.integration.test.js). Frontendul va consuma OpenAPI și va reîncărca starea după un semnal.
- **Evidence:** Planul aprobat pentru Înscrieri, repartizare și listă de așteptare și D-036–D-037.

## C-007 · API de prezență, QR și pontaj
- **Status:** approved
- **Confirmed:** 2026-11-29
- **Interface:** REST JSON sub `/attendance`, documentat în `GET /openapi.json`. Coordonatorul atribuit configurează politica evenimentului, citește QR-ul pe tură, confirmă documentele și prezența la locație și corectează justificat pontajul. Voluntarul scanează pentru repartizarea proprie confirmată, marchează pauzele și citește propriul pontaj. Scrierile folosesc sesiunea și CSRF din C-004.
- **Guarantee:** Scanările și formarea intervalelor respectă D-038. O cheie de operație retransmisă cu aceeași cerere întoarce rezultatul original. Se calculează separat orele validate după D-039. Reviziile motivate păstrează scanările inițiale. PostgreSQL păstrează joburile de neprezentare și finalizare.
- **Updates:** `GET /attendance/updates` livrează semnale autentificate după commit. La conectare și reconectare clientul recitește REST. Datele despre documente și QR-ul brut nu apar în semnale.
- **Consumers:** [Teste HTTP și PostgreSQL](../../backend/test/attendance.integration.test.js), C-006 pentru confirmarea și închiderea repartizării și clientul care va consuma OpenAPI.
- **Evidence:** D-038, D-039 și aprobarea planului Prezență, QR și pontaj la 29.11.2026.

## C-008 · API de verificare a identității și documente de voluntariat
- **Status:** approved
- **Confirmed:** 2026-11-29
- **Interface:** API privat sub `/documents`, descris în OpenAPI. Încărcarea fotografiei acceptă corp binar JPEG sau PNG. Verificatorul desemnat citește fotografia prin backend și consemnează decizia. Proprietarul citește starea. Sesiunea și protecția CSRF urmează C-004.
- **Verification:** Accesul urmează D-040. Ștergerea este persistentă și se reia după restart. Rezultatul devine eligibil pentru consum numai după ștergere și validarea reviziei curente.
- **Issuance:** Operatorii autorizați emit, anulează și reemit setul conform D-041. Backendul alege modul demonstrativ sau oficial pe baza configurației. Numerele sunt separate pe serie. O cheie de operație reluată întoarce aceeași emitere în cadrul modului. Coordonatorul atribuit descarcă ambele PDF-uri prin backend. Sursa corectată cere anulare și reemitere cu număr nou. Emiterea oficială completează șabloanele validate, lasă spații pentru semnare externă și livrează PDF-uri fără marcaj demonstrativ. Actele oficiale pot fi generate numai pentru configurația și sursele aprobate de asociație.
- **Consumers:** [Teste HTTP și PostgreSQL](../../backend/test/documents.integration.test.js), eligibilitatea, participarea, prezența și clientul care consumă OpenAPI.
- **Evidence:** D-040, D-041 și aprobarea planului Documente.

## Consumed
No provider interfaces have been identified.

## External
## C-003 · Livrarea tranzacțională prin Resend
- **Status:** approved
- **Confirmed:** 2026-11-25
- **Interface:** Resend `POST https://api.resend.com/emails` prin HTTPS, cu autentificare Bearer, expeditor verificat și header `Idempotency-Key`.
- **Guarantee:** Reluările unui job folosesc aceeași cheie și același link. Backend-ul se bazează pe fereastra de 24 de ore documentată de furnizor și oprește reluarea când linkul expiră. Un rezultat ambiguu rămas după termenul linkului trece în starea `REVIEW`. Aplicația aplică separat consumul unic al acțiunii în PostgreSQL.
- **Consumers:** [Adaptor și worker](../../backend/src/identity/identity-mail.ts).
- **Evidence:** D-028, [API Resend](https://resend.com/docs/api-reference/emails/send-email) și [cheile de idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys).
