# Architecture — VolunTrack

## Runtime topology

```mermaid
flowchart LR
  Browser["React browser"]
  CF["Cloudflare DNS and edge protection"]
  Tunnel["Cloudflare Tunnel"]
  Edge["Caddy and Vite assets"]
  API["NestJS REST, SSE and workers"]
  DB[("Private RDS PostgreSQL 17")]
  Bucket[("Cloudflare R2 EU")]
  Backup[("Private encrypted S3")]
  Mail["Resend"]
  Browser -->|HTTPS| CF --> Tunnel -->|Verified TLS| Edge
  Edge -->|/api| API
  API -->|Verified TLS| DB
  API --> Bucket
  API --> Mail
  DB -->|Logical backup and erasure journal| Backup
```

Caddy and NestJS run in separate containers on EC2 in Stockholm. The
public hostname uses Cloudflare Tunnel and edge rate limiting. VolunTrack
accounts authenticate directly with the application. The API uses the same browser
origin as the frontend. Caddy strips the `/api` prefix and blocks OpenAPI
at the public edge. The backend serves the OpenAPI JSON from
`GET /openapi.json` on the local or operator-only endpoint. Controller
decorators generate the specification. Authentication uses cookies and
CSRF on mutations. SSE sends change signals and REST provides fresh state.
[Deployment runbook](../deployment/runbook.md) · [API contracts](CONTRACTS.md)

## Data model

The Prisma schema declares 50 models. The following diagram shows the main
workflow relationships. The schema and SQL migrations hold the exact keys,
constraints, transaction functions, and role grants.

```mermaid
erDiagram
  IdentityAccount ||--o{ ParticipationRequest : submits
  PlanningEvent ||--o{ PlanningLocation : includes
  PlanningEvent ||--o{ PlanningShift : schedules
  PlanningEvent ||--o{ ParticipationRequest : receives
  PlanningShift ||--o{ PlanningPosition : contains
  PlanningPosition ||--o{ ParticipationPlacement : bounds
  ParticipationPlacement ||--o| AttendanceTimesheet : tracks
```

[Prisma schema](../../backend/prisma/schema.prisma) · [SQL migrations](../../backend/prisma/migrations) · [Backup and restoration](../privacy/restore.md)

## Backend modules

The backend foundation in `backend/` uses NestJS 11 on Node.js 24 LTS. The build generates the Prisma 7 client before TypeScript 5.9 compiles the application and client to CommonJS. Docker Compose uses PostgreSQL 17 on a named volume and starts the compiled backend after the one-shot migrator exits successfully. The backend connects with the application role. The bootstrap account creates the roles, and the migrator owns the application and local shadow databases and runs the explicit seed. [Readiness contract](CONTRACTS.md#c-001--readiness-ul-backendului)

The initial migration creates only the three historical relations. Q-009 supplies their seed. The application role can read the historical tables. Jest runs against a separate Compose volume with synthetic data, through the same command locally and in GitHub Actions. [Local commands](../../README.md#pornirea-backendului)

The additive identity migration creates separate relations for accounts, profiles,
sessions, email challenges, delivery jobs, login counters and audit. The application
role can insert audit entries, and reading them requires a separate authorized
database role. The NestJS identity module shares the existing Prisma provider.
PostgreSQL transactions keep challenge consumption, initial password setup,
password resets, approvals and audit atomic. An advisory lock serializes staff
and delegation changes that affect the last active administrator or permission
checks. [API contract](CONTRACTS.md#c-004--api-de-identitate-și-acces)

Identity email jobs are created in the same transaction as their challenges. The
worker takes a short database lease and rebuilds the same signed link on retry,
using a runtime secret. D-029 permits a manual Resend check in a dedicated local
Compose project with a separate PostgreSQL volume and a loopback HTTPS proxy.
Automated tests use an in-process simulated transport. Staging and production
have their own configuration and credentials. Resend delivery in staging was confirmed under Q-011 and by provider checks in Primary. [Delivery contract](CONTRACTS.md#c-003--livrarea-tranzacțională-prin-resend) · [Local setup](../../README.md#testare-locală-cu-resend)

The planning module persists events, locations, shifts, planned breaks, role
positions and active or revoked coordinator assignments. PostgreSQL constraints
keep each location in its shift's event and each role unique per shift. Event
mutations and publication lock the event row before checking the current
assignment and publication requirements. Coordinator assignment locks the
target account in the event organization's scope before locking the event.
Public reads use a dedicated field
projection. The migration initializes the eight approved roles and the
organization's break policy. [Planning contract](CONTRACTS.md#c-005--api-de-planificare-disponibilitate-și-integrarea-eligibilității)

Eligibility stores weekly availability and entire-date exceptions. It evaluates
the volunteer's schedule using Bucharest calendar dates and UTC shift and break
instants. Training history retains confirmations, renewal requests and
cancellations. The training service checks the current permission and an active
participation link before writing. Profile edits invalidate an existing identity
verification in the same transaction as the edit and audit. Changes that can
affect future assignments leave a durable review record. Participation supplies the live relationships, reservations, notifications and
transactional confirmation. The documents module supplies physical verification results under D-042.

Planning detail, shift edits, publication checks and eligibility evaluation
await relation reads sequentially on the existing transaction connection.
Planning fetches breaks and positions for the selected shifts in batches and
groups them by shift ID. Eligibility reads the position, role, shift and
event with a parameterized PostgreSQL join scoped to the volunteer's
organization. These reads avoid relying on the deprecated queue in
node-postgres. The PostgreSQL integration tests check overlapping commands
on each connection, including overlaps that do not emit a warning.
[Backend checks](../../README.md#verificarea-backendului)

Participation persists an event request and each proposed or confirmed placement.
A position has an ordered queue and time-limited offers. The owning accounts
are locked before events and positions. FIFO promotion re-reads eligibility and
capacity after those locks, and a move replaces the source reservation in the
same transaction as destination confirmation. When the queue changes before
the transaction acquires the event lock, it retries with the current account set.
The scheduler stores deadlines and acknowledges jobs in the transaction that
applies their effects. A restart retries work whose transaction rolled back.
API users re-read scoped REST state after reconnecting to the SSE stream.
[Participation contract](CONTRACTS.md#c-006--api-de-participare-repartizare-și-listă-de-așteptare)

Attendance links a timesheet to a confirmed placement and checks current
eligibility and event-scoped administrative verification within the scan
transaction. The transaction locks the accounts, event and position in the
same order as participation. It uses the PostgreSQL clock for the scan and a
separate signing context for the shared, minute-rotated shift QR. Retry
identifiers return the original operation result. Breaks and on-site decisions
refer to the visit that recorded them. Timesheet corrections append a revision
with the coordinator's decision. Corrections require recorded attendance
and preserve the scans and their original scheduled window. Eligibility losses
that affect an open visit are recorded in the transaction that changes the
relevant prerequisite.

The participation scheduler uses a separate job kind for attendance deadlines.
Confirmation schedules the first job, and the migration seeds work for existing
confirmed placements whose shifts have yet to end. A job records no-shows at
shift end and wakes again after the checkout window when a scan exists. Worker
and manual validation lock the volunteer's account before checking credited
time for the Bucharest day. Attendance sends private change signals in a
separate SSE feed and keeps contract metadata and QR codes out of those signals.
[Attendance contract](CONTRACTS.md#c-007--api-de-prezență-qr-și-pontaj)

The documents module records in-person identity outcomes. One assigned
coordinator records the outcome for the current volunteer profile revision.
The SQL write checks the event, accounts and assignment under lock and records
the result, audit and eligibility work in one transaction. The app role has
no direct permission to publish an outcome.

The official certificate and report use verified profile data, the coordinator
account, the contract reference and validated timesheet credit. Numbering is
transactional. Official template acceptance is tied to the configured digest.
Archive copies retain the original rendering inputs and cancellation lineage.
The archive has restricted access and survives account closure. The Privacy
module publishes the versioned policy and processes due records with bounded
PostgreSQL transactions. [Documents and privacy contracts](CONTRACTS.md)

Messaging keeps one event-scoped thread per volunteer. Current account and event
locks protect authorization and creation; the two recipient cursors persist
independently of coordinator revocation. Data access derives from the current
assignment, while completed read evidence remains in the thread. A publication
commits one row per authorized recipient together with its rendered content.
The delivery worker uses a persisted claim and the same Resend key for safe
retries. SSE provides identifiers so clients can reload authorized REST state.
[Messaging contract](CONTRACTS.md#c-010--api-pentru-mesaje-anunțuri-și-notificări)

Administration uses scoped reads and restricted PostgreSQL functions for
policy and catalog writes. A shared configuration lock orders scheduling and
new role associations against administrative edits. Custom roles are marked at
first use, even when a later privacy operation removes their last training
reference. Policy and catalog changes leave an organization audit entry.
Reporting reads the current attendance graph and aggregates scoped records in
PostgreSQL, using the local timesheet day and the configured no-show window.
[Administration and reporting contracts](CONTRACTS.md#c-011--api-de-raportare-operațională)

Editorial media saves access scope, publication and quotas in PostgreSQL.
Sharp decodes the original and emits only optimized WebP. The private object
adapter uses S3 operations. Public reads check the published event and image
before delivering bytes. Upload reservations and deletion leases persist in
PostgreSQL, while a private local S3Mock volume holds the bytes. The erasure
journal prevents a restored catalog from publishing a previously withdrawn
image. [Editorial media contract](contracts/imagini-editoriale.md#c-013--api-pentru-imagini-editoriale)

The deployed application uses a separate React frontend (TypeScript, Vite, Tailwind) and a NestJS modular monolith (TypeScript) with REST/OpenAPI, SSE and PostgreSQL through Prisma. Docker Compose serves local development. Jest and PostgreSQL integration tests run in GitHub Actions. D-003 and D-005 through D-009 describe the approved technical and design constraints. D-012 through D-017 record the organizational clarifications. [Scope and acceptance criteria](PROJECT-BRIEF.md)

| Module | Conceptual entities and responsibilities |
|---|---|
| Identity and organization | Account, session, volunteer profile, permission, coordinator assignment, organization policy and administrative records of identity and document verification |
| Eligibility | Weekly availability, date exception, skill, general and specialized training confirmations and role associations |
| Planning | Event, location, shift, volunteer role and position with capacity |
| Participation and waiting list | Participation request, proposed and confirmed assignment, waiting-list entry, offer and persistent job |
| Attendance and reporting | Attendance interval, on-site confirmation, planned break, actual break, timesheet validation and audit entry |
| Documents and communication | Certificate, template, announcement, conversation, message, notification and email delivery |

REST governs authenticated actions. The backend enforces access by event and permission. Access roles and volunteer roles are separate concepts. Assignment, capacity and offer changes use PostgreSQL transactions. Each FIFO queue belongs to an exact role and shift. An eligible volunteer who accepts a coordinator-authorized assignment enters that queue when capacity is unavailable. Accepting a FIFO offer confirms that authorized assignment after transactional revalidation. Job state and deadlines persist in PostgreSQL. The dashboard receives SSE updates after commit and retrieves the current state through REST after reconnecting. Historical aggregates, pilot activity and synthetic data remain distinct.

D-009 requires Docker locally and PostgreSQL in Docker for integration tests. It permits managed PostgreSQL for public deployment while keeping the public backend containerized. D-045 records the approved data-governance configuration. Q-004 records Stockholm for the restricted presentation environment. Operational use with real data remains subject to Q-023. A sleeping process cannot deliver the next offer until it resumes. Expired offers are rejected using the stored deadline. Email delivery requires a verified sender before the pilot.

The association checks identity, age and required documents in person. VolunTrack
stores administrative confirmations and generates unsigned PDFs for physical
signature. [Data protection and activation checks](../privacy/GDPR.md)

## Screen inventory

The React frontend renders these screens from the approved mock or the shared
composition. It consumes REST and SSE on the same HTTPS origin under `/api`.
C-014 documents additive reads for the UI. Playwright covers role-scoped flows
against isolated PostgreSQL and captures the screens in both themes at both
reference viewports. [Design registry](../design/registry.yaml) ·
[API contracts](CONTRACTS.md)

| ID | Screen |
|---|---|
| DS-001 | Access and account recovery |
| DS-002 | Profile, approval status, availability and training |
| DS-003 | Available events |
| DS-004 | Event detail and registration |
| DS-005 | My schedule, offers, QR and breaks |
| DS-006 | My hours and certificates |
| DS-007 | Messages, notifications and announcements by permission |
| DS-008 | Managed events, drafts, editing and capacity |
| DS-009 | Registrations, waiting list and assignments |
| DS-010 | Live attendance, on-site confirmation, corrections and certificate issuance |
| DS-011 | Users, approvals, training, permissions and assignments |
| DS-012 | Organization policies and statistics |
