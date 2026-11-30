# Integrarea frontend a politicii și a Documentelor

Interfața și aprobările DS-001 și ale paginii de confidențialitate se programează în etapa frontend. Contractele de integrare sunt C-004 și C-008–C-010, iar schema rulată este disponibilă la `GET /openapi.json`.

1. Oferă acces public în română și engleză la politica din `GET /privacy/policy?locale=ro|en`, inclusiv rezumatul pentru minori. Indică versiunea și contactul asociației și lasă schimbarea limbii accesibilă înainte de înregistrare.
2. Afișează confidențialitatea înainte de colectare și cere o acțiune explicită de luare la cunoștință. După această acțiune, trimite `email`, `locale` și `privacyVersion` din răspunsul afișat, prin fluxul HTTPS și CSRF din C-004. La 409 recitește versiunea și cere confirmarea pentru noul text. Înregistrările acceptate păstrează răspunsul generic 202. Consimțământul promoțional rămâne o acțiune separată dacă funcția devine disponibilă.
3. Consumă linkurile de verificare și resetare prin POST pe calea indicată de email. Păstrează tokenul din fragment în client până la consum și evită jurnalizarea sau includerea lui în parametri de căutare.
4. Pentru verificare fizică, afișează separat starea identității și documentele administrative pentru participare. Numai coordonatorul desemnat primește datele de comparație și trimite decizia cu revizia afișată. La 409 recitește profilul și solicitarea. Actele și acordurile se prezintă fizic.
5. La Documente, folosește `documentNumber`, evidențiază modul demonstrativ și ghidează semnarea fizică pentru actele oficiale. Coordonatorul își completează numele în cont, iar administratorul declară explicit coordonatorul autorizat la emitere. Voluntarul își poate vedea starea, iar fluxurile de descărcare și arhivare respectă rolurile din contracte.
6. Confirmă explicit consecințele închiderii contului și trimite `DELETE /identity/account`. Curăță starea clientului după 204 și trimite persoana către informațiile despre drepturi. Caracteristicile care păstrează stare locală evită reținerea datelor private sau refolosirea unei sesiuni închise.

[Contractele API](../agents/CONTRACTS.md) · [Politica și controalele de activare](GDPR.md)

## Mesaje și anunțuri

Încarcă firele și inboxul prin REST. Deschiderea efectivă a conversației trimite cursorul ultimului mesaj afișat. Recitește permisiunile și starea după semnalele SSE. Afișează textul ca text, iar editorul unui fir afișează starea comunicată de câmpul `writable`. Rutele clientului trebuie să preia linkul dintr-un anunț și să afișeze conținutul după autentificare, conform C-010.
