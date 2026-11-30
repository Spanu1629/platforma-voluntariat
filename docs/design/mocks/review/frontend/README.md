# Lotul de review frontend

Compozițiile extind direcția aprobată pentru DS-003–005. Machetele existente rămân referințele lor vizuale. `api-delta.js` arată acțiunile și etichetele care se aliniază la D-052 în randarea de review.

Frontendul respectă preferința de sistem pentru mișcare redusă prin `prefers-reduced-motion`. Absența comenzii „Pauză animații” din antet este o diferență cerută pentru implementarea DS-003–005.

| Ecran | Sursa folosită | Maparea componentelor și stărilor |
|---|---|---|
| DS-001 | [Acces](DS-001.html) | Panou de înregistrare, autentificare, recuperare și informare publică. Formularele din linkurile de email păstrează compoziția pentru câmpul de parolă și feedback. |
| DS-002 | [Compoziția comună](compozitii.html) | Formularul de profil folosește câmpurile și secțiunile din panoul de detaliu. Instruirile și excepțiile folosesc rândurile, etichetele și stările listei. Închiderea contului folosește dialogul de confirmare. |
| DS-003 | [Catalog aprobat](../../approved/DS-003.html) și delta API | Filtru „Locație”, locuri disponibile sau indisponibile și caruselul deja aprobat. |
| DS-004 | [Detaliu aprobat](../../approved/DS-004.html) și delta API | Solicitare unică pe eveniment, carduri informative pentru ture și cele trei etape ale fluxului real. |
| DS-005 | [Program aprobat](../../approved/DS-005.html) și delta API | Dialogul existent arată previzualizarea camerei și acțiunea de scanare. Agenda păstrează ordinea și stările prioritare. |
| DS-006 | [Compoziția comună](compozitii.html) | Lista orelor și a documentelor, etichete de validare și detaliul unei înregistrări. Istoricul rămâne în flux vertical. |
| DS-007 | [Mesaje](DS-007.html) | Panouri alăturate pe desktop, un singur panou pe mobil și formular pentru publicare. Inboxul, firul închis și livrările refolosesc rândurile și mesajele de stare. |
| DS-008 | [Compoziția comună](compozitii.html) | Listă și detaliu de eveniment. Formulare pentru planificare, carduri DS-003 pentru imagini, dialog pentru publicare sau retragere. |
| DS-009 | [Compoziția comună](compozitii.html) | Listă verticală de solicitări și repartizări, detalii în panou și dialog cu motiv pentru excepții. |
| DS-010 | [Prezență în timp real](DS-010.html) | Roster și acțiuni prioritare, QR rotativ, dialoguri pentru confirmare și corecții, listă pentru documente. |
| DS-011 | [Compoziția comună](compozitii.html) | Liste, filtru, detaliu, stări de aprobare și dialog. Aceeași structură se aplică instruirilor și delegărilor. |
| DS-012 | [Compoziția comună](compozitii.html) | Formulare cu validare pentru politici, listă pentru roluri și carduri pentru indicatorii agregați. |

Exemplele de încărcare, gol, eroare, succes, text lung, un rezultat și controale apar în [stările comune](compozitii.html?view=states). Machetele folosesc date demonstrative și oferă interacțiuni locale pentru review.

## Reproducere

Rulează scriptul de captură cu Playwright 1.65.1, Chromium 159.0.8154.6 și axe-core. Directorul `screens/review/frontend/` păstrează PNG-urile la dimensiunea nativă și manifestul celor 46 de variante. Scriptul pornește un server loopback și capturează machetele cu fonturile locale.
