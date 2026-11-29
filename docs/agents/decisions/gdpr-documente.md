# Conformitate GDPR și documente

## D-042 · Verificarea fizică a identității și a documentelor
- **Status:** approved
- **Date:** 2026-11-30
- **Confirmed:** 2026-11-30
- **Rule:** Asociația verifică fizic identitatea, vârsta și documentele obligatorii pentru participare, inclusiv acordurile reprezentanților legali când sunt necesare. Administratorul desemnează un singur coordonator atribuit evenimentului, iar coordonatorul consemnează rezultatul, data și responsabilul. Actele și acordurile rămân în afara aplicației.
- **Eligibility:** Numele, prenumele sau data nașterii modificate invalidează rezultatul și declanșează reevaluarea tranzacțională. Datele de contact păstrează rezultatul pentru eligibilitate. Localitatea folosită pentru emiterea oficială trebuie să coincidă cu localitatea verificată. Păstrăm regulile de vârstă, program, pauze și roluri și blocăm participarea efectivă și check-in-ul în lipsa confirmărilor obligatorii.
- **Why:** Confirmarea fizică reduce datele păstrate și păstrează verificarea necesară eligibilității.
- **Migration:** Eliminăm infrastructura exclusiv pentru fotografiile actelor. Invalidăm rezultatele anterioare fără proveniență fizică verificabilă. D-031 continuă să guverneze imaginile editoriale.
- **Evidence:** Deciziile transmise la 30.11.2026 ca aprobate de responsabilul proiectului și Manu Roxana, reprezentantul legal. [Documentația GDPR](../../privacy/GDPR.md)
- **Source:** user · confidence high

## D-043 · Emitere oficială VT și semnare fizică
- **Status:** approved
- **Date:** 2026-11-30
- **Confirmed:** 2026-11-30
- **Rule:** VolunTrack emite la cererea voluntarului certificatul și raportul anexat, completate automat conform art. 10 din Legea nr. 78/2014. Folosește numele, prenumele, data nașterii și localitatea din profilul verificat, numele coordonatorului din cont și numărul și data contractului introduse manual de coordonator. CNP-ul este o linie completabilă fizic. Asociația întocmește, semnează, înregistrează și păstrează contractele în afara aplicației.
- **Issuer:** Asociația Mâini Mici Suflete Mari, CIF 47925402, Str. Horea, nr. 88, Dumbrăveni, județul Sibiu. Reprezentant legal Manu Roxana. Serie VT începând cu VT-0001. Păstrăm versiunea emisă, numerele, anularea motivată și legătura reemiterii. Documentele demonstrative au serie și marcaj distincte. Pilotul folosește o bază demonstrativă separată.
- **Why:** Documentele se folosesc operațional și trebuie să poată fi verificate și eliberate de asociație.
- **Activation:** Aprobarea modelelor de către Manu Roxana a fost comunicată. Q-022 urmărește asocierea exemplarului aprobat cu versiunea instalată și probele juridice și tehnice rămase.
- **Evidence:** Deciziile asociației și aprobarea planului consolidat. [Art. 10–11](https://aviatie.mai.gov.ro/documente/incadrari/lege78.pdf)
- **Source:** user · confidence high

## D-044 · Retenția datelor și protecția evidențelor legale
- **Status:** approved
- **Date:** 2026-11-30
- **Confirmed:** 2026-11-30
- **Rule:** Profilul și contactul durează cât timp contul este activ. La închidere se revocă accesul și se șterg în maximum 30 de zile, cu excepții legale motivate. Mesajele private durează 12 luni după încheierea evenimentului, notificările 90 de zile, logurile de securitate 12 luni. Pontajele, certificatele, rapoartele și evidența contractelor durează cinci ani de la încetarea documentată a contractului, sub rezerva arhivării legale. Statisticile complet anonimizate pot fi păstrate nelimitat.
- **Why:** Termenele limitează stocarea și protejează evidențele necesare după închiderea unui cont.
- **Records:** Arhivăm separat minimul legal necesar. Păstrăm excepțiile pe evidență cu temei, referință și termen. Testăm restaurarea izolată și reaplicarea ștergerilor realizate după copia restaurată. Datele personale ale pilotului universitar se șterg la 30 de zile după evaluare.
- **Evidence:** Politica asociației comunicată și planul consolidat aprobat. [Retenție](../../privacy/GDPR.md#retenție-și-ștergere-pe-categorii)
- **Source:** user · confidence high

## D-045 · Transparență, guvernanță și furnizori GDPR
- **Status:** approved
- **Date:** 2026-11-30
- **Confirmed:** 2026-11-30
- **Rule:** Asociația este operator. Manu Roxana răspunde din partea asociației, cu contact la mainimici.sufletemari@gmail.com. Planul include politica publică RO/EN, informarea minorilor și luarea la cunoștință versionată la înregistrare. Temeiurile sunt evaluate pe operațiune. Registrul de prelucrare, DPIA preventivă, evaluările interesului legitim și procedurile privind drepturile și incidentele însoțesc lansarea.
- **Providers:** EC2 și RDS PostgreSQL criptat în Frankfurt, Cloudflare DNS/CDN și R2 Standard cu jurisdicție UE pentru imagini editoriale, Resend pentru emailuri tranzacționale. Asociația controlează conturile și administrația. Datele personale și API-urile private nu sunt cache-uite public. DPA-urile și transferurile efective sunt verificate la configurare.
- **Why:** Asociația are nevoie de trasabilitatea prelucrărilor și controlul furnizorilor folosiți.
- **Delivery:** Etapa prezentă livrează backendul. Interfața și aprobările vizuale DS-001 și ale politicii urmează în etapa dedicată.
- **Evidence:** Aprobările GDPR și planul consolidat comunicate de responsabilul proiectului și asociație. [Guvernanță](../../privacy/GDPR.md)
- **Source:** user · confidence high
