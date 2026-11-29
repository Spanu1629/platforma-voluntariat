# Prezență, QR și pontaj

## D-038 · Scanarea QR și confirmarea prezenței

- **Status:** approved
- **Date:** 2026-11-29
- **Confirmed:** 2026-11-29
- **Rule:** Coordonatorul atribuit vede QR-ul semnat comun unei ture, rotit la 60 de secunde. Voluntarul autentificat cu repartizare confirmată, eligibilitate și documente confirmate poate face check-in sau reveni începând implicit cu 15 minute înainte, până la finalul turei. Fereastra configurabilă de după tură, implicit 30 de minute, permite check-out. Scanările sunt idempotente și folosesc ora serverului.
- **On-site:** Dacă opțiunea este activă, primul check-in păstrează ora scanării și așteaptă verificarea vizuală a coordonatorului atribuit. Voluntarul poate închide intervalul în așteptare. O nouă intrare este permisă după soluționare. Respingerea motivată păstrează istoricul și permite o nouă solicitare. O confirmare nesoluționată trimite pontajul la verificare.
- **Invalidation:** Pierderea eligibilității sau a confirmării documentelor permite doar check-out-ul cu QR valid pentru intervalul deja deschis și trimite pontajul la verificare. Retragerea, mutarea și anularea repartizării opresc scanările și trimit intervalul deschis la verificare, păstrând istoricul.
- **Why:** Sosirea este atestată separat de calculul orelor. Fluxul poate înregistra o plecare fără a autoriza participarea în continuare.
- **Evidence:** Punctele 1–3 ale aprobării planului Prezență, QR și pontaj. [D-007](../DECISIONS.md#d-007--qr-temporar-și-confirmare-opțională-la-locație).
- **Source:** user · confidence high

## D-039 · Calculul pontajului și documentele administrative de participare

- **Status:** approved
- **Date:** 2026-11-29
- **Confirmed:** 2026-11-29
- **Rule:** Orele validate automat se limitează la prezența validată în intervalul programat al turei, cu pauzele efectuate deduse o singură dată. La cel puțin 4 ore de prezență cumulată în tură, înainte de deducere, se cere o pauză efectuată continuă de minimum 30 de minute. Timpul dintre o ieșire și o revenire este absență. Pontajul incomplet sau neconform cere verificare și corecțiile coordonatorului sunt motivate și auditate.
- **Documents:** Evidența administrativă minimă aparține voluntarului și evenimentului, cu reutilizare între turele evenimentului. Coordonatorul atribuit înregistrează rezultatul, data, persoana responsabilă, numărul și data contractului și confirmarea aplicabilă minorilor. Documentele neconfirmate blochează check-in-ul. Verificarea identității urmează fluxul distinct D-016.
- **Why:** Regulile de pauză se aplică prezenței efective, iar documentele confirmate în afara platformei rămân verificabile înaintea fiecărei ture.
- **Evidence:** Punctele 1, 4 și 5 ale aprobării planului Prezență, QR și pontaj. [D-015 și D-016](reguli-organizatorice.md).
- **Source:** user · confidence high
