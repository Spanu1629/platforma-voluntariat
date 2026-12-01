# Fișa de predare P16 · VolunTrack

**Proiect** — VolunTrack este o aplicație web pentru gestionarea voluntarilor
și evenimentelor unei asociații. Revizia de aplicație `1dc517a` este instalată
în Primary. Evaluatorul intră prin Cloudflare Access cu o adresă autorizată.
[Aplicația live](https://voluntrack.dev) · [Raportul proiectului](docs/PROJECT-REPORT.md)

| Criteriu | Dovadă |
| --- | --- |
| Fluxuri funcționale și roluri | Matricea de acceptare urmărește accesul, eligibilitatea, planificarea, FIFO, QR, orele, mesageria, notificările, imaginile și documentele. Recuperarea ofertelor după restart a trecut pe EC2. [Matricea P16](docs/deployment/acceptance.md) |
| Bază relațională, migrări și seed | 50 de modele Prisma, 13 migrări pentru revizia instalată. Seedul istoric încarcă agregatele ediției 2025 prin comandă explicită. [Schema](backend/prisma/schema.prisma) · [Migrări](backend/prisma/migrations) · [Date istorice](EVENT.md) |
| API, Docker, CI și HTTPS | Contractele REST și SSE, OpenAPI generat din NestJS, Docker Compose, GitHub Actions și domeniu HTTPS. [Arhitectură](docs/agents/ARCHITECTURE.md) · [Instrucțiuni locale](README.md#pornirea-backendului) · [CI](https://github.com/Spanu1629/platforma-voluntariat/actions) |
| Cel puțin 10 teste, dintre care 6 de eligibilitate | 162 de verificări backend trecute în 16 suite, șapte verificări dedicate cotelor și 106 scenarii Chromium. [Eligibilitate](backend/test/eligibility.integration.test.js) · [Rezultate și capturi](docs/deployment/acceptance.md) |
| Cel puțin 25 de commituri în minimum 8 zile | Commitul de integrare `ada50d9` conține 120 de commituri pe 11 zile de autor distincte. [PR #14](https://github.com/Spanu1629/platforma-voluntariat/pull/14) |
| Cel puțin 8 decizii și 10 intrări AI | Registrul are 49 de decizii aprobate. Jurnalul consemnează sesiunile efective cu AI. [Decizii](docs/agents/DECISIONS.md) · [Jurnal](AI_LOG.md) |
| Pilot și feedback | Pilotul cu 15 colegi, confirmarea probelor pe teren și raportul anonim țin de runda cu participanți reali. Feedbackul asociației se consemnează după demonstrație. [Criteriile pilotului](docs/agents/PROJECT-BRIEF.md#istoric-pilot-și-acceptare) · [Instrucțiuni și scenarii](docs/PILOT.md) · [Evidența discuțiilor](INTERVIEW.md#13-feedback-după-demonstrație) |

Pentru verificare locală, urmează README. Pentru evaluarea vizuală și funcțională,
folosește capturile și rezultatele testelor. Accesul participanților reali se
deschide după verificările de protecție a datelor. [README](README.md) ·
[GDPR](docs/privacy/GDPR.md#verificări-obligatorii-înainte-de-activarea-cu-date-reale)
