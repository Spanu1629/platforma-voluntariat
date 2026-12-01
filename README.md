# VolunTrack – Platformă web pentru gestionarea voluntarilor și a evenimentelor caritabile

VolunTrack este un proiect universitar pentru coordonarea voluntarilor Asociației „Mâini Mici, Suflete Mari”. Aplicația web acoperă planificarea turelor, înscrierea voluntarilor, evidența prezenței și validarea orelor pentru o singură organizație. Asociația organizează evenimente caritabile și activități pentru copii și familii în Dumbrăveni, Mediaș și Sibiu. La data documentării, organizatorii comunicau direct programul și responsabilitățile. [Informații furnizate de asociație](INTERVIEW.md)

**Aplicația live** este disponibilă direct la [voluntrack.dev](https://voluntrack.dev). Primary rulează revizia `cbf0d24` și folosește autentificarea proprie VolunTrack pentru zonele protejate.
Pilotul cu participanți reali este o etapă separată.

| Pentru evaluare | Documente |
| --- | --- |
| Predare P16 | [Fișa de predare](SUBMISSION.md), [raportul proiectului](docs/PROJECT-REPORT.md), [cerințele aprobate](docs/agents/PROJECT-BRIEF.md) |
| Implementare | [Arhitectură, API și date](docs/agents/ARCHITECTURE.md), [contracte REST și SSE](docs/agents/CONTRACTS.md), [schema Prisma](backend/prisma/schema.prisma) |
| Verificare | [Acceptare și rezultate](docs/deployment/acceptance.md), [capturi Primary](docs/design/screens/implementation/primary-1dc517a/README.md), [capturi funcționale staging](docs/design/screens/implementation/staging-1dc517a/README.md), [CI](https://github.com/Spanu1629/platforma-voluntariat/actions) |
| Pilot și prezentare | [Instrucțiuni și scenarii](docs/PILOT.md) |
| Operare | [Runbook](docs/deployment/runbook.md), [restaurare](docs/privacy/restore.md), [condiții GDPR](docs/privacy/GDPR.md) |

## Funcționalități

| Domeniu | Funcționalități aprobate |
| --- | --- |
| Conturi și acces | Autentificare prin email și parolă, verificarea adresei, recuperarea accesului, profil, aprobare, disponibilitate și instruiri. Accesul coordonatorilor depinde de evenimentele atribuite și de permisiunile delegate. |
| Evenimente și ture | Ciorne și publicare, locații, ture, roluri și capacități. Modificările esențiale ale unei ture cu înscrieri, oferte sau intrări în așteptare cer anulare motivată, notificare și recreare. |
| Înscrieri și repartizare | Solicitare la nivel de eveniment, repartizare propusă de coordonator și confirmare automată după acceptare și reverificare. Dacă poziția este ocupată, acceptarea propunerii înscrie voluntarul eligibil în coada FIFO a rolului și turei autorizate. |
| Prezență și ore | Check-in și check-out prin QR temporar, confirmare opțională la locație, pauze, calculul orelor și corecții auditate. Pontajele conforme se validează automat, iar tabloul de prezență se actualizează în timp real. |
| Identitate și documente | Verificare fizică a identității și vârstei, cu rezultat consemnat de coordonatorul autorizat. Asociația gestionează manual contractele și actele, iar aplicația păstrează evidența verificării. |
| Comunicare | Interfață și șabloane de sistem în română și engleză, anunțuri în aplicație și prin email, conversații private text pe eveniment. |
| Adeverințe și statistici | Certificat de voluntariat și raport de activitate în PDF, după validarea orelor, cu numerotare și semnare externă. Statistici pentru voluntari activi și neprezentări, cu prag configurabil pentru neprezentări repetate. |

## Reguli principale

- Vârsta minimă generală este 15 ani, cu praguri și condiții specifice pe rol. Instruirea generală este obligatorie. Activitățile de coordonare, amenajare/logistică și ateliere creative cer și instruire specializată. Asociația desfășoară instruirile, iar aplicația consemnează finalizarea, fără expirare automată. [Eligibilitate și planificare](docs/agents/PROJECT-BRIEF.md#conturi-eligibilitate-și-planificare)
- Limitele zilnice efective sunt de 4 ore pentru minori și 8 ore pentru adulți, cumulate pe organizație în fusul `Europe/Bucharest`. Pentru adulți, 6–8 ore sunt recomandate și sunt permise ture de 1–3 ore. Turele nu se suprapun, au minimum 30 de minute între ele, iar cele de minimum 4 ore cer o pauză de cel puțin 30 de minute. [Reguli de program](docs/agents/PROJECT-BRIEF.md#conturi-eligibilitate-și-planificare)
- Sistemul oferă automat locul eliberat primului voluntar eligibil din coada FIFO a combinației rol–tură. Acceptarea ofertei confirmă repartizarea deja autorizată, după reverificare tranzacțională. Oferta rezervă locul în exclusivitate, implicit 12 ore și cel târziu până la începutul turei. Voluntarul se poate retrage singur cu cel puțin o oră înainte de tură. Schimbarea turei sau rolului cere accept și reverificare. [Înscrieri și repartizare](docs/agents/PROJECT-BRIEF.md#înscrieri-prezență-și-ore) · [Q-014](docs/agents/OPEN-QUESTIONS.md#q-014--cum-se-leagă-lista-de-așteptare-fifo-de-repartizarea-decisă-de-coordonator)
- QR-ul comun, semnat, se rotește la 60 de secunde. Confirmarea opțională la locație păstrează ora scanării. Validarea prezenței și validarea pontajului sunt distincte. Calculul reflectă timpul efectiv din tură, inclusiv întârzierile și plecările anticipate, și scade doar pauzele efectuate. [Prezență și ore](docs/agents/PROJECT-BRIEF.md#înscrieri-prezență-și-ore)
- Participarea efectivă și check-in-ul cer documente confirmate. Asociația gestionează actele justificative în afara aplicației. Identitatea și vârsta se verifică fizic la asociație. Activarea cu date reale depinde de validarea temeiului, a garanțiilor și a verificărilor de acceptare. [Identitate, contracte și documente](docs/agents/PROJECT-BRIEF.md#identitate-contracte-și-documente) · [Verificări GDPR](docs/privacy/GDPR.md#verificări-obligatorii-înainte-de-activarea-cu-date-reale)

## Stack și arhitectură

| Componentă | Alegere aprobată |
| --- | --- |
| Frontend separat | React, TypeScript, Vite și Tailwind, cu interfețe responsive pentru voluntari, coordonatori și administratori |
| Backend | Monolit modular NestJS în TypeScript. REST documentat cu Swagger/OpenAPI și Server-Sent Events (SSE) pentru actualizări în timp real |
| Persistență | PostgreSQL și Prisma, cu tranzacții pentru capacitate și programul voluntarului, plus joburi persistente în PostgreSQL |
| Dezvoltare și verificare | Docker Compose pentru backend și PostgreSQL local, Jest, teste de integrare cu PostgreSQL în Docker și GitHub Actions |
| Deploy public | Caddy și Cloudflare Tunnel cu TLS verificat, EC2 și RDS PostgreSQL private la Stockholm, ECR cu imagini ARM, R2 privat și Resend |

Backendul grupează modulele pentru identitate și organizație, eligibilitate, planificare, înscrieri și listă de așteptare, prezență și raportare, documente și comunicare. Joburile își păstrează termenele și progresul la restart și se reiau idempotent. Actualizările SSE se publică după commit, iar interfața recitește starea prin REST după reconectare. [Arhitectură](docs/agents/ARCHITECTURE.md), [decizii aprobate](docs/agents/DECISIONS.md)

## Pornirea backendului

Repository-ul se clonează cu `git clone https://github.com/Spanu1629/platforma-voluntariat.git`. Comenzile pornesc din checkout.

Ai nevoie de Docker Engine, Docker Compose v2 și Node.js 24 LTS pentru frontend și buildurile locale. Copiază `.env.example` ca `.env` în rădăcină și înlocuiește parolele `POSTGRES_PASSWORD`, `MIGRATOR_PASSWORD` și `APP_PASSWORD` cu trei valori distincte generate prin `openssl rand -hex 32`. Pentru interfața cu autentificare, setează și `IDENTITY_PUBLIC_URL=https://localhost:3443` și un `IDENTITY_SECRET` hexazecimal independent de 32 de octeți. Transportul de email local rămâne `disabled` în proba standard. Bootstrapul configurează rolurile pe un volum gol. Pentru un volum existent, folosește aceleași credențiale. [Variabilele necesare](.env.example)

```bash
docker compose config --quiet
docker compose up -d --build --wait
curl -i http://127.0.0.1:3000/health/ready
```

Backendul este disponibil local pe portul 3000, cu opțiunea `VOLUNTRACK_PORT` pentru un alt port pe host. PostgreSQL rulează în rețeaua Compose. `docker compose down` oprește proiectul și păstrează volumul bazei de date. [Contractul de readiness](docs/agents/CONTRACTS.md#c-001--readiness-ul-backendului)

După migrare, încarcă explicit agregatele istorice aprobate cu `docker compose run --rm migrate npm run db:seed`. Poți rula comanda de mai multe ori. Pentru verificarea istoricului de migrări în baza shadow locală, folosește `docker compose run --rm migrate npm exec -- prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code`. [Agregatele aprobate](EVENT.md#9-utilizarea-datelor-în-voluntrack)

## Operarea modulului de identitate

- Configurează `IDENTITY_PUBLIC_URL` cu originea HTTPS a aplicației și
  `IDENTITY_SECRET` cu o valoare unică de 32 de octeți în format hex.
  Folosește secrete distincte pe medii. Păstrează secretul stabil cât timp
  linkurile emise sunt valabile. Backendul publică schema JSON la
  `/openapi.json`. Clientul și API-ul folosesc aceeași origine pentru cookie
  și CSRF. Dacă un proxy de încredere termină TLS, setează
  `IDENTITY_TRUSTED_PROXIES` cu IP-urile sau CIDR-urile sale explicite.
- Pentru primul administrator, validează adresa persoanei desemnate în afara
  aplicației. Rulează o singură dată `node dist/identity/bootstrap-admin.js`
  în mediul backend cu `IDENTITY_ADMIN_EMAIL` furnizat la runtime și parola
  transmisă pe stdin din mecanismul de secrete. Comanda refuză repetarea când
  există deja un administrator. Contul dezvoltatorului se inițializează
  separat în baza de dezvoltare.
- Suita de integrare folosește transportul simulat. Proba manuală locală
  urmează instrucțiunile de mai jos. Pentru un mediu publicat,
  configurează `IDENTITY_MAIL_TRANSPORT=resend`, `IDENTITY_MAIL_FROM` și
  `RESEND_API_KEY` cu expeditorul de pe domeniul verificat la furnizor.
  Producția folosește propriul set de variabile și credențiale. Păstrează
  urmărirea clickurilor dezactivată pentru emailurile de acces.
- Un link deschis prin GET păstrează acțiunea disponibilă. Clientul trimite
  `token` și `password` în corpul POST la verificare, resetare sau activare,
  cu dovada CSRF în antet. O probă manuală de staging poate folosi un client
  API cu cookie jar. Consemnează numai rezultatele, fără tokenuri sau linkuri
  complete. Pentru joburi în starea `REVIEW`, verifică starea la furnizor
  înaintea unei noi trimiteri.

[Contractul de identitate](docs/agents/CONTRACTS.md#c-004--api-de-identitate-și-acces) · [Acceptarea în staging](docs/agents/plans/identitate-si-acces.md#acceptarea-livrării-în-staging) · [Q-011](docs/agents/OPEN-QUESTIONS.md#q-011--ce-expeditor-va-livra-emailurile-reale-ale-pilotului)

### Testare locală cu Resend

Pornește din rădăcina worktree-ului. Creează fișierul privat
`.env.resend.local` dacă lipsește. Git îl ignoră.

```bash
if [ ! -e .env.resend.local ]; then
  (umask 077 && touch .env.resend.local)
fi
```

Deschide fișierul într-un editor local. Adaugă următoarele câmpuri și completează
valorile după semnul `=`. Generează separat fiecare dintre cele patru valori hex
cu `openssl rand -hex 32`. Păstrează aceleași valori pentru volumul local
existent și pentru linkurile active.

```dotenv
POSTGRES_PASSWORD=
MIGRATOR_PASSWORD=
APP_PASSWORD=
IDENTITY_SECRET=
RESEND_API_KEY=
```

Introdu la `RESEND_API_KEY` o cheie cu permisiunea **Sending access**.
Fișierul Compose suplimentar setează `IDENTITY_MAIL_TRANSPORT=resend`,
`IDENTITY_MAIL_FROM=onboarding@resend.dev` și
`IDENTITY_PUBLIC_URL=https://localhost:3443`. Destinatarul este adresa
asociată contului tău Resend. Introdu-o când înregistrezi contul local
de probă. [Restricția expeditorului de test](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain)

```bash
resend_compose() (
  unset POSTGRES_PASSWORD MIGRATOR_PASSWORD APP_PASSWORD IDENTITY_SECRET RESEND_API_KEY
  docker compose --project-name voluntrack-resend-local --env-file .env.resend.local \
    -f compose.yaml -f compose.resend.local.yaml "$@"
)
resend_compose config --quiet
resend_compose up -d --build --wait
resend_ca_dir="$(mktemp -d)"
resend_compose cp caddy:/data/caddy/pki/authorities/local/root.crt "$resend_ca_dir/root.crt"
curl --fail --silent --show-error --retry 5 --retry-connrefused \
  --cacert "$resend_ca_dir/root.crt" https://localhost:3443/health/ready
```

Folosește certificatul `root.crt` și un client API cu cookie jar pentru
`https://localhost:3443`. Păstrează numai rezultatele, fără istoricul
cererilor, capturi sau valori sensibile. Folosește `config --quiet` la
validarea Compose pentru a evita afișarea configurației cu secrete.

1. Cere `GET /identity/csrf` și păstrează cookie-ul emis. La fiecare POST
   trimite acel cookie, `Origin: https://localhost:3443` și valoarea
   `token` din răspuns în headerul `X-CSRF-Token`.
2. Trimite `POST /identity/register` cu `email`, versiunea acceptată din `GET /privacy/policy` în `privacyVersion` și, opțional, `locale` în
   corpul JSON. Așteaptă HTTP 202 și mesajul de verificare. În
   `POST /identity/email/verify` trimite în JSON `token` cu valoarea de după
   `#token=` din link și `password` cu parola inițială. Așteaptă HTTP 204.
3. Trimite `POST /identity/password/request` cu `email` în corpul JSON.
   Așteaptă HTTP 202 și mesajul de resetare. În
   `POST /identity/password/reset` trimite în JSON câmpurile `token`
   și `password` cu tokenul nou și parola nouă. Așteaptă HTTP 204.
   Dacă un mesaj lipsește, verifică starea trimiterii în dashboardul Resend.

Oprește proiectul cu `resend_compose down`. Volumul bazei locale și
certificatul se păstrează între rulări. Proba locală urmează D-029.
Acceptarea livrării în staging rămâne condiționată de Q-011, iar deploymentul
public de Q-004. [D-029](docs/agents/decisions/identitate-si-acces.md#d-029--probă-manuală-locală-cu-expeditorul-de-test-resend)

#### Rezultatul probei locale din 25 noiembrie 2026

Proba a folosit contractul C-002, în vigoare la data testării.

Backendul a răspuns cu HTTP 200 prin HTTPS. Resend a acceptat ambele mesaje la prima încercare, iar destinatarul a confirmat primirea lor.

- Verificarea adresei a returnat HTTP 202 la înregistrare, 200 la deschiderea linkului, 204 la confirmare și 400 la refolosire.
- Resetarea parolei pe același cont a returnat HTTP 202 la solicitare, 200 la deschiderea linkului, 204 la resetare și 400 la refolosire. Cu parola nouă, autentificarea și accesul la profil au returnat HTTP 200, iar deconectarea a returnat 204.

#### Repetarea probei D-029 cu D-030 și C-004

Pe 25 noiembrie 2026, la commitul `91d6418`, backendul a răspuns cu HTTP 200 prin HTTPS. Resend a acceptat ambele mesaje la prima încercare, iar destinatarul a confirmat primirea lor.

- Înregistrarea fără parolă a returnat HTTP 202 și a creat contul fără hash. Linkul s-a deschis cu HTTP 200, confirmarea fără parolă a primit 400, iar stabilirea parolei inițiale a primit 204. Refolosirea a primit 400. Autentificarea și accesul la profilul în așteptarea aprobării au returnat 200.
- Solicitarea resetării a returnat HTTP 202, deschiderea linkului 200, resetarea 204 și refolosirea 400. Parola inițială și sesiunea anterioară au fost respinse cu 401. Autentificarea cu parola nouă și accesul la profil au returnat 200, iar deconectarea 204.

## Planificare și eligibilitate

`GET /events` și `GET /events/{eventId}` citesc catalogul public. Administratorii
și coordonatorii folosesc rutele `/planning` pentru ciorne, locații, ture, roluri,
poziții și publicare, conform atribuțiilor. Voluntarii cu email verificat pot
gestiona disponibilitatea proprie prin `GET` și `PUT /eligibility/availability`.
Operațiile care modifică date folosesc aceeași origine și dovadă CSRF ca identitatea.
Consultați schema generată la `GET /openapi.json`.

Migrarea inițializează catalogul de roluri și politica de pauze în PostgreSQL.
Serviciul de instruiri și evaluatorul sunt verificate cu date sintetice. Modulul
de înscrieri conectează stările reale de participare la rutele de gestionare a
instruirilor. Confirmarea repartizării cere rezultatul verificării fizice din D-042. [Contractul backend](docs/agents/CONTRACTS.md#c-005--api-de-planificare-disponibilitate-și-integrarea-eligibilității)

## Înscrieri și listă de așteptare

API-ul autentificat `/participation` gestionează solicitările pe eveniment,
propunerile de rol și tură, repartizările, retragerile și ofertele FIFO.
`GET /participation/me` recitește starea voluntarului, iar
`GET /participation/events/{eventId}` citește solicitările unui eveniment
pentru coordonatorul atribuit. Notificările se citesc prin
`GET /participation/notifications`, iar fluxul `GET /participation/updates`
semnalează modificările confirmate. Joburile PostgreSQL reiau lucrul după
restart. Confirmările cu date reale urmează D-042 și criteriile de activare GDPR.
[Contractul de participare](docs/agents/CONTRACTS.md#c-006--api-de-participare-repartizare-și-listă-de-așteptare)

## Documente și GDPR

Pentru o probă, pornește un proiect Compose separat, cu propriul volum
PostgreSQL și `DOCUMENTS_DEMO=true`. Folosește date sintetice în testele
tehnice. Seria demonstrativă este separată de VT.

Pentru emiterea oficială, montează manifestul versiunii aprobate și setează
`DOCUMENTS_OFFICIAL_TEMPLATE_FILE` (calea absolută) și
`DOCUMENTS_OFFICIAL_TEMPLATE_SHA256` (amprenta exactă din evidența aprobării).
Manifestul conține `approvalReference`, `rendererVersion` (2),
`organizationId` (`voluntrack`), `certificateTitle` și `reportTitle`.
Aprobarea modelelor a fost comunicată. Activarea cere verificarea exemplarului
aprobat și a condițiilor din Q-022. PDF-urile folosesc profilul verificat,
contul coordonatorului, referința contractului și evidența orelor. Se semnează
fizic la asociație.

Backendul oferă politica versionată și contractul de luare la cunoștință,
confirmările fizice, închiderea contului și arhiva cu retenție. Integrarea
frontend urmează [ghidul de integrare](docs/privacy/frontend.md) și [contractele API](docs/agents/CONTRACTS.md).
[Politica GDPR și lansarea](docs/privacy/GDPR.md)

## Mesaje, anunțuri și notificări

API-ul privat `/messaging` oferă conversații pe voluntar și eveniment,
confirmări explicite de citire, publicare în aplicație și livrare tranzacțională.
Workerul păstrează starea în PostgreSQL și trimite cazurile incerte la verificare
manuală. Pentru staging cu furnizor real rămâne aplicabil Q-011. [Contractul Mesaje](docs/agents/CONTRACTS.md#c-010--api-pentru-mesaje-anunțuri-și-notificări)

## Administrare și raportare

Rutele private `/administration` oferă politica organizației, administrarea
rolurilor și acces autorizat la datele de lucru despre voluntari și instruiri.
Voluntarii își administrează competențele informative la `/identity/profile/skills`.
Raportul JSON `/reporting/summary` urmărește prezența, timpul validat și
neprezentările în intervalul și domeniul selectat. OpenAPI și registrul
descriu parametrii și drepturile fiecărei operații.
[Contractele de raportare și administrare](docs/agents/CONTRACTS.md#c-011--api-de-raportare-operațională)

## Imagini editoriale

API-ul `/media` gestionează ciorne, publicare explicită și retragere pentru
imaginea platformei, coperta și galeria evenimentului. Rutele private aplică
sesiunea, CSRF și atribuirea. Backendul servește numai WebP optimizat și
verifică vizibilitatea curentă la fiecare cerere.

În dezvoltare, Compose pornește S3Mock în rețeaua proiectului și păstrează
imaginile pe volumul `media-data`. Testele folosesc un proiect și un bucket
izolate. Proba pe R2 și configurarea contului, bucketului și alertelor de
furnizor se fac la deployment.
[Contractul de imagini](docs/agents/contracts/imagini-editoriale.md#c-013--api-pentru-imagini-editoriale) ·
[Restaurarea datelor](docs/privacy/restore.md#restaurare-controlată)

## Verificarea backendului

Rulează `bash backend/test/run-integration.sh` din rădăcina repository-ului. Suita creează un proiect Compose temporar, aplică migrarea pe un volum separat și folosește numai date sintetice. Aceeași comandă rulează în GitHub Actions. [Workflowul de integrare](.github/workflows/backend-ci.yml)

Testele de prezență acoperă rotația QR, check-in și check-out, confirmarea la
locație, pauzele, reverificarea eligibilității, corecțiile și recuperarea joburilor
din PostgreSQL. Operațiile sunt documentate la `GET /openapi.json`, în grupul
`Attendance`. Importul rezultatului real al verificării identității și
activarea cu date reale sunt descrise separat.
[Contractul de prezență](docs/agents/CONTRACTS.md#c-007--api-de-prezență-qr-și-pontaj) ·
[Verificările înainte de activare](docs/privacy/GDPR.md#verificări-obligatorii-înainte-de-activarea-cu-date-reale)

Testele de planificare și eligibilitate urmăresc comenzile PostgreSQL active
pe fiecare conexiune tranzacțională. Ele verifică serializarea citirilor și
un număr constant de comenzi la citirea planului cu mai multe ture.
[Verificări cu AWS RDS și pg 9](docs/agents/OPEN-QUESTIONS.md#q-020--cum-validăm-compatibilitatea-cu-aws-rds-și-pg-9)

Cu Node.js 24 LTS activ, rulează din `backend/`:

```bash
npm ci
npm run build
node -e "require('./dist/generated/prisma/client.js')"
```

Buildul rulează `npm run prisma:generate` înainte de compilarea TypeScript în CommonJS. Generarea, compilarea și încărcarea clientului funcționează fără PostgreSQL sau credențiale.

## Frontend React

În Docker Compose local, pornește backendul cu `IDENTITY_PUBLIC_URL=https://localhost:3443`,
`IDENTITY_SECRET` generat local și transportul de email pentru mediul ales.
Într-un terminal separat, rulează `npm ci` și `npm run dev` din `frontend/`. Deschide
`https://localhost:3443` și folosește certificatul local pentru acest mediu.
Vite proxiază `/api` la backendul local. Pentru un port diferit, setează
`VOLUNTRACK_API_ORIGIN` la originea backendului. Aplicația așteaptă o origine HTTPS
comună pentru SPA și API. Instalarea publică folosește ruta Caddy `/api` și protecțiile Cloudflare descrise în runbook.

```bash
cd frontend
npm ci
npm run typecheck
npm run lint
npm run build
npx playwright install --with-deps chromium
cd ..
bash frontend/test/run-e2e.sh --workers=3
```

Scriptul e2e creează un proiect Docker izolat cu PostgreSQL și conturi sintetice,
dezactivează livrarea emailului și elimină volumele de test la ieșire.
`npm run screenshots` capturează separat toate ecranele la 320 × 720 și
1440 × 900 în light și dark cu răspunsuri sintetice. Capturile merg implicit în
`frontend/test-results`. `VOLUNTRACK_SCREEN_DIR` indică un director de evidență.
[Contractele API](docs/agents/CONTRACTS.md#c-014--proiecțiile-de-citire-pentru-frontend) ·
[Registrul de design](docs/design/registry.yaml)

## Date și validare

- **Istoric:** seed-ul folosește agregatele ediției „Trenulețul Moșului” din 20.12.2025, cu 24 de voluntari, opt roluri și patru intervale. Alocările nominale, capacitățile pe rol și tură și pontajele individuale sunt necunoscute. [Datele evenimentului](EVENT.md)
- **Pilot:** minimum 15 colegi vor testa un eveniment demonstrativ separat, inclusiv confirmarea opțională la locație în cel puțin o tură. Pilotul poate include adulți și minori eligibili, după verificările asociației. Adeverințele vor avea serie proprie și marcaj demonstrativ. Raportarea va fi anonimă, iar datele personale din aplicație se vor șterge la 30 de zile după evaluare, cu excepțiile motivate de obligații legale de păstrare. [Criteriile pilotului](docs/agents/PROJECT-BRIEF.md#istoric-pilot-și-acceptare)
- **Teste și predare:** datele sintetice rămân separate de istoric și pilot. Verificările automate includ integrarea pe PostgreSQL, suitele de eligibilitate, reluarea joburilor și scenariile Playwright. Cerințele complete de predare sunt în brief. [D-006](docs/agents/DECISIONS.md#d-006--separarea-istoricului-de-demonstrație), [criterii de acceptare](docs/agents/PROJECT-BRIEF.md#istoric-pilot-și-acceptare)

## Documentație și lucru în repository

- Glosarul proiectului și jurnalul sesiunilor sunt în [CONTEXT.md](CONTEXT.md) și [AI_LOG.md](AI_LOG.md).
- Regulile de lucru și întrebările încă deschise sunt în [AGENTS.md](AGENTS.md) și [registrul de întrebări](docs/agents/OPEN-QUESTIONS.md). Deciziile, contractele și regulile de design păstrează traseul de la machete la implementare. [Ordinea livrării](docs/agents/PROJECT-BRIEF.md#ordinea-livrării)
- Politica de prelucrare, testul interesului legitim și cerințele de activare sunt în [documentația GDPR](docs/privacy/GDPR.md).
- Analiza avizelor și remedierile backendului sunt în [documentația de securitate a dependențelor](docs/security/DEPENDENCIES.md).
- Registrul se verifică cu `python3 docs/agents/tools/ledger-lint.py`. Comenzile de verificare frontend sunt în secțiunea Frontend React. [Q-003](docs/agents/OPEN-QUESTIONS.md#q-003--which-installation-run-build-test-and-quality-commands-will-the-selected-stack-provide)

## Utilizarea aplicației

- Administratorul deschide **Utilizatori** pentru aprobări și accesul
  coordonatorilor. **Administrare** oferă politica organizației, rolurile
  de voluntariat și imaginea platformei.
- Coordonatorul lucrează din **Evenimente gestionate** și **Prezență**.
  În evenimentele atribuite propune repartizări, urmărește capacitatea,
  confirmă prezența când este necesar și revizuiește pontajul.
- Voluntarul își completează profilul și disponibilitatea, alege un
  eveniment din catalog și solicită participarea. **Programul meu**
  afișează propunerile, turele și scanarea QR. **Orele și adeverințele
  mele** afișează istoricul validat și documentele disponibile.

## Configurarea și verificarea unui eveniment

În **Evenimente gestionate**, salvează detaliile, locațiile, turele și rolurile
prin butonul din fiecare formular. Verifică lista coordonatorilor desemnați.
Fiecare tură indică starea configurării. Dacă publicarea este blocată,
dialogul enumeră câmpurile lipsă și turele la care se referă.

Capacitatea arată separat locurile confirmate, ofertele active rezervate
pentru lista FIFO și locurile disponibile. Propunerile inițiale sunt afișate
separat pentru personal. Pozițiile și turele care au repartizări în istoric
se păstrează. Folosește anularea motivată pentru turele viitoare afectate.

Din **Programul meu**, voluntarul poate cere verificarea fizică lângă oferta
care o impune. În **Profil** poate alege un eveniment eligibil. Administratorul
desemnează un coordonator atribuit evenimentului, iar acesta consemnează
rezultatul verificării fizice. Documentele de identitate se prezintă la locație.
Bulina din **Mesaje** indică mesaje sau notificări necitite. Notificările au
acțiunea **Marchează ca citit**.

[Runbook de operare](docs/deployment/runbook.md)
