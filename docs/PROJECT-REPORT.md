# Raportul proiectului P16 · VolunTrack

VolunTrack gestionează voluntari, evenimente caritabile, roluri, ture,
repartizări, prezență și documente pentru o singură asociație. Aplicația
are trei roluri globale. Administratorul gestionează accesul și
configurația. Coordonatorul lucrează în evenimentele atribuite și poate
avea responsabilitatea contextuală de organizator. Voluntarul gestionează
profilul, disponibilitatea, înscrierile, programul și mesajele.

## Arhitectură și criterii de predare

Frontendul React folosește REST și SSE pentru actualizarea datelor.
Backendul NestJS verifică autorizația, termenele, eligibilitatea și
capacitatea în tranzacții PostgreSQL. Prisma declară 50 de modele și
gestionează 13 migrări pentru revizia acceptată. Docker Compose oferă
medii izolate. GitHub Actions verifică aplicația și artefactele de
release. OpenAPI este disponibil operatorilor prin backend. Rutarea
publică filtrează specificația la Caddy.
[Arhitectură și ecrane](agents/ARCHITECTURE.md) · [Contracte](agents/CONTRACTS.md)

Predarea acoperă conturile și rolurile, eligibilitatea, planificarea,
listele FIFO, prezența QR, pauzele, pontajul, mesageria, notificările,
raportarea, documentele PDF și imaginile editoriale. Registrul de
acceptare urmărește toate cele 49 de decizii active și criteriile P16.
Istoricul depășește 25 de commituri în minimum opt zile. Jurnalul
conține zece intrări datate despre contribuțiile AI.
[Matricea P16 și rezultatele](deployment/acceptance.md) · [Jurnal evidențe AI](../AI_LOG.md)

## Utilizare și verificare

Administratorul inițializează accesul și atribuie coordonatori.
Coordonatorul creează o ciornă, configurează locația și turele, salvează
rolurile cu capacitate și verifică publicarea. Voluntarul completează
profilul și disponibilitatea, solicită participarea, primește propunerea
și răspunde din „Programul meu”. Verificarea fizică se solicită din
profil sau de lângă oferta care o cere. După confirmare, prezența se
înregistrează prin QR. Orele sunt validate conform ferestrei și politicii
evenimentului. Mesajele și notificările se sincronizează între sesiuni.
[Instrucțiunile de utilizare și dezvoltare](../README.md) · [Runbook](deployment/runbook.md)

Revizia acceptată are 162 de teste backend trecute în 16 suite, șapte
teste dedicate cotelor și 106 scenarii Playwright. Staging a verificat
inclusiv concurența pentru ultimul loc, FIFO, notificările, backupul și
restaurarea, R2, primirea emailului în Gmail și QR pe telefon fizic.
[Rularea OCI](https://github.com/Spanu1629/platforma-voluntariat/actions/runs/46603420150) · [Dovezi staging](design/screens/implementation/staging-1dc517a/README.md)

## Publicare

Primary a preluat digesturile reviziei `1dc517a`, cu PostgreSQL propriu,
13 migrări, bucket R2 separat și tunel dedicat la `voluntrack.dev`.
Verificările de origine, DNS, TLS, Cloudflare Access, PostgreSQL, R2,
Resend și restaurare S3 sunt în registrul de acceptare. Verificarea
autentificată cu administratorul Primary a trecut prin ruta publică.
PR #14 a intrat în `main` prin `ada50d9`. După dezafectarea staging,
PITR a restaurat baza într-o clonă privată iar verificarea a trecut în
14 minute și 43 de secunde. Punctul restaurat avea o vechime de
4 minute și 24 de secunde la începutul exercițiului. Proba de restart pe EC2 a confirmat recuperarea unei oferte expirate, ordinea FIFO și lipsa unei notificări duplicate. [Acceptarea Primary](deployment/acceptance.md#primary--1-decembrie-2026)

## Condiții pentru activarea cu date reale

Pregătirea tehnică a Primary precedă pilotul. Condițiile documentate
pentru contracte, minori, protecția datelor, transferuri și emiterea
oficială se validează cu asociația înaintea activării pentru utilizatori
reali. Evenimentul demonstrativ și invitațiile au o etapă separată.
Criteriul P16 de pilot rămâne deschis. El cere minimum 15 colegi
participanți, o probă de verificare la locație care lasă o scanare la
distanță nevalidată și un raport agregat anonim cu rezultate și
feedback. Dovezile din staging acoperă scenariile tehnice cu date
sintetice. [Fișa proiectului](agents/PROJECT-BRIEF.md#istoric-pilot-și-acceptare)
[Criteriile GDPR](privacy/GDPR.md#verificări-obligatorii-înainte-de-activarea-cu-date-reale)
