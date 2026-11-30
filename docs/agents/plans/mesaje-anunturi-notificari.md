# Mesaje, anunțuri și notificări

Planul aprobat acoperă backendul NestJS și PostgreSQL. Contractul propus inițial drept C-009 devine C-010, deoarece C-009 documentează API-ul și retenția GDPR. Migrarea `20261130020000_messaging` este a opta, după `20261130010000_gdpr_documents`. Frontendul este rezervat etapei dedicate.

## Conversații și citire

- Un fir privat pe voluntar și eveniment. Voluntarul, coordonatorul atribuit sau administratorul organizației poate iniția un fir când există o repartizare confirmată în termen, o ofertă activă sau o poziție în așteptare, inclusiv suspendată.
- După pierderea ultimei legături, păstrăm accesul la istoric pentru participanții autorizați și blocăm scrierea. Revocarea atribuirii retrage accesul coordonatorului.
- Numai deschiderea explicită a firului înaintează cursorul de citire. Pentru mesajul voluntarului contează un coordonator atribuit. Pentru mesajul către voluntar contează voluntarul. Dovada înregistrată rămâne dacă atribuirea coordonatorului este revocată.
- Mesajele sunt exclusiv text, paginate, cu trimitere idempotentă. Scrierile folosesc sesiune și CSRF. Semnalele SSE reflectă schimbări comise, cu identificatori și fără conținut privat. La reconectare clientul recitește REST.

## Anunțuri și email

- Coordonatorul publică în evenimentul atribuit. Administratorul are în plus audiența voluntarilor activi și aprobați din organizație. Audiențele de eveniment folosesc repartizările confirmate, ofertele active și listele de așteptare. Suprapunerile se deduplică.
- Publicarea fixează audiența și conținutul într-o tranzacție. O corecție se publică separat. Sunt disponibile textul propriu și șabloanele RO/EN pentru informații despre eveniment și actualizări de program.
- Emailul tranzacțional conține titlul și linkul către aplicație. Workerul reverifică accesul destinatarului, persistă revendicarea, refolosește cheia și același conținut după restart. O livrare incertă după fereastra sigură trece în verificare manuală. Q-011 urmărește proba cu expeditorul real.

## GDPR

Termenul mesajelor este de 12 luni calendaristice de la încheierea efectivă a evenimentului. Notificările expiră la 90 de zile. Curățarea rulează în loturi pe PostgreSQL. Închiderea contului aplică ștergerea relațiilor personale prin C-009. Restaurarea izolată reaplică ștergerile și termenele înaintea reluării traficului.

## Probe

Suita verifică accesul și revocarea, confirmarea monotonă a citirii, publicarea concurentă, deduplicarea audiențelor, confidențialitatea SSE, reluarea livrării și retenția după încheiere. Rulăm verificarea schemei și suita completă pe PostgreSQL, inclusiv testul listei și ordinii exacte a migrărilor. [Fereastra de idempotency Resend](https://resend.com/docs/dashboard/emails/idempotency-keys)
