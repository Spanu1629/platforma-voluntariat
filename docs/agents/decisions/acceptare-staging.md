# Remedieri de acceptare în Staging

## D-053 · Sesiuni și linkuri de acces în interfață
- **Status:** approved
- **Confirmed:** 2026-12-01
- **Rule:** Formularul cu două câmpuri de parolă este disponibil după verificarea unui link valid de activare, resetare sau verificare a adresei, conform D-030. Linkurile folosite, expirate și invalide afișează starea. Sesiunea implicită folosește un cookie de browser. „Ține-mă minte” păstrează cookie-ul până la limita existentă pe server. Pagina de login redirecționează contul autentificat către zona rolului, iar linkurile de acces rămân disponibile.
- **Why:** Prima testare a găsit formulare afișate pentru linkuri consumate și a cerut control explicit asupra persistenței sesiunii.
- **Evidence:** Prima rundă de acceptare în Staging și planul aprobat la 01.12.2026.
- **Impact:** C-004, [identitate](../../../backend/src/identity), [formularele de autentificare](../../../frontend/src/access.tsx).

## D-054 · Prezență individuală, aprobare și sincronizare
- **Status:** approved
- **Confirmed:** 2026-12-01
- **Rule:** Afișează separat programul turei, starea prezenței individuale și confirmarea coordonatorului. Folosește cele trei roluri de acces existente. „Organizator” descrie responsabilitatea asociată delegării în eveniment. Aprobarea voluntarului creează în aceeași tranzacție o notificare proprie și o sarcină de email tranzacțional. Reutilizează SSE și recitirile REST după reconectare. Păstrează propunerea responsabilului și acceptarea voluntarului. Afișează motivul refuzului pe baza validării existente.
- **Why:** Acceptarea a confirmat prezențe și aprobări persistente cu proiecții insuficiente. Prima repartizare viza o tură deja începută, iar clientul afișa o eroare generică.
- **Evidence:** Prima rundă de acceptare în Staging și planul aprobat la 01.12.2026.
- **Impact:** C-003, C-006, C-007, C-009, C-010, C-012, C-014, [prezență](../../../backend/src/attendance), [participare](../../../backend/src/participation) și [notificări](../../../backend/src/messaging).

## D-055 · Retestare cu un eveniment sintetic repetabil
- **Status:** approved
- **Confirmed:** 2026-12-01
- **Rule:** Pregătește evenimentul demonstrativ și conturile pe runde în Staging. Păstrează evidența rundelor și datele de acceptare anterioare. Stochează credențialele sintetice în SSM și folosește adrese controlate pentru probele emailurilor reale. Promovarea, integrarea în main și dezafectarea așteaptă aprobarea acceptării. Proba PITR nativă urmează validării Primary și dezafectării Staging.
- **Why:** Prima tură de test nu oferea poziții viitoare. Retestarea are nevoie de ture active, viitoare și istorice și de date reproductibile.
- **Evidence:** Prima rundă de acceptare în Staging și planul aprobat la 01.12.2026.
- **Impact:** [Generator](../../../deploy/scripts/staging-demo.cjs), [scenariul de acceptare](../../deployment/runbook.md#runda-de-retestare-staging), D-006, D-044.
