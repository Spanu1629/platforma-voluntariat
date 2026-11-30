# Mesaje, anunțuri și notificări

## D-046 · Conversații private și confirmarea citirii
- **Status:** approved
- **Date:** 2026-11-30
- **Confirmed:** 2026-11-30
- **Rule:** Un fir privat pe voluntar și eveniment. Voluntarul, coordonatorul atribuit sau administratorul organizației poate iniția un fir cu cel puțin o repartizare confirmată în termen, ofertă activă sau intrare în așteptare, inclusiv suspendată. După pierderea ultimei legături, participanții autorizați păstrează accesul la istoric, iar trimiterea mesajelor se blochează. Revocarea coordonatorului retrage accesul acestuia.
- **Read:** Deschiderea explicită avansează cursorul de citire. Numai coordonatorul atribuit confirmă citirea mesajului voluntarului, iar voluntarul confirmă citirea mesajului primit. Dovada înregistrată rămâne după revocarea coordonatorului.
- **Retention:** Aplică D-044. Mesajele se șterg la 12 luni de la încheierea efectivă a evenimentului și sunt incluse în reaplicarea ștergerilor după restaurare. Scrierea este idempotentă, iar semnalele SSE conțin identificatori.
- **Why:** Accesul urmărește relațiile de participare și atribuirea curentă. Citirea este o acțiune explicită a destinatarului.
- **Evidence:** Confirmarea planului Mesaje și adaptarea la GDPR din 30.11.2026. [Planul adaptat](../plans/mesaje-anunturi-notificari.md)
- **Source:** user · confidence high

## D-047 · Publicarea anunțurilor și livrarea tranzacțională
- **Status:** approved
- **Date:** 2026-11-30
- **Confirmed:** 2026-11-30
- **Rule:** Coordonatorul publică pentru grupurile din evenimentul atribuit. Administratorul poate selecta și voluntarii activi și aprobați din organizație. Textul propriu și variantele RO/EN pentru informații despre eveniment și actualizări de program se fixează la publicare împreună cu destinatarii. O corecție se publică separat.
- **Delivery:** Workerul reverifică eligibilitatea destinatarului înaintea livrării și reia cu aceeași cheie și același conținut în fereastra sigură. Emailul conține titlul și linkul. Livrarea rămasă incertă se confirmă manual. Notificările se șterg după 90 de zile.
- **Why:** Destinatarii primesc un anunț consecvent și pot reciti conținutul în aplicație, iar reluările evită dublarea emailului.
- **Evidence:** Confirmarea planului Mesaje din 30.11.2026 și D-024, D-028, D-044. [Idempotency în Resend](https://resend.com/docs/dashboard/emails/idempotency-keys)
- **Source:** user · confidence high
