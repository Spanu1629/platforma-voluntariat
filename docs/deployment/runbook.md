# Operarea VolunTrack

1. Verifică în AWS Settings regiunea Stockholm, Free Plan, soldul și data expirării. Autentifică profilul local în browser. Pentru configurarea inițială a celor două medii rulează `bash deploy/aws/provision.sh` cu AWS CLI pe acel profil. După dezafectarea staging, pregătește hostul existent prin pasul 3. Scriptul de provisionare inițială setează `WithStaging=yes`. Comanda verifică bugetul și folosește exclusiv regiunea și stackul aprobate.
2. În Cloudflare folosește bucketurile R2 private Standard cu jurisdicție UE. Stochează chei limitate la bucket și chei Resend de trimitere separate în Parameter Store Standard, sub căile descrise mai jos. Introdu credențialele direct în consola furnizorului ori Parameter Store. Parolele bazei și secretele de sesiune se generează cu scriptul de pregătire.
3. Din checkout-ul revizuit, rulează `bash deploy/aws/prepare-host.sh <SHA>`. Comanda verifică starea stackului, pregătește hostul și bazele prezente în outputurile CloudFormation prin SSM și verifică arhiva de configurare prin SHA-256. Rulează verificarea de cotă în fiecare cont extern înainte de conectarea aplicației.
4. Construiește și verifică imaginile OCI cu workflow-ul Deployment checks and release images. Verifică SHA256SUMS, metadatele și fișierele din toate straturile OCI cu Gitleaks. În sesiunea AWS temporară, publică imaginile în ECR privat cu `publish-images.py`. Scriptul eliberează digesturile după finalizarea scanării ECR Basic, în absența constatărilor Critical și High. Transmite aceleași digesturi scriptului release.sh. Comanda rulează migratorul și verifică API-ul. Când se cere tunelul, verifică readiness prin interfața locală a conectorului. Oprește conectorul dacă acesta nu reușește să se conecteze.
5. Configurează mai întâi aplicația Cloudflare Access pentru toate căile de pe hostname, cu politica restrânsă aprobată. Creează apoi un tunel dedicat fiecărui mediu. Ruta către origine este HTTPS la edge:443, cu numele public al mediului și CA-ul public al Caddy la /origin/root.crt. Volumul comun cu tunelul conține numai certificatul public. Activează verificarea certificatului. În configurarea CDN permite cache doar pe /assets/ și adaugă bypass pentru /api/. Verifică în browser certificatul public, camera și streamurile SSE înainte de promovare. La origine, rutele schemei OpenAPI răspund cu 404 înainte de direcționarea API către backend.
6. În SNS, confirmă subscrierea operatorului la topicul stackului. Instalează unitățile din deploy/systemd și activează timerul de backup după prima migrare pentru fiecare bază în uz. Rulează o copie imediat. Confirmă restaurarea S3 într-un PostgreSQL izolat, rejocul ștergerilor, absența retrimiterii emailurilor și reconcilierea cu R2. Proba PITR nativă are loc după validarea mediului Primary și dezafectarea stagingului. Consemnează RPO și RTO măsurate pentru fiecare probă.

## Parametri manuali

Prefixul este /voluntrack-demo. Parametrii staging și primary primesc fiecare valorile r2-access-key, r2-secret, resend și tunnel ca SecureString Standard. Calea config/r2-endpoint primește endpointul S3 UE ca String Standard. Valorile reale rămân în Parameter Store și runtime. Pentru migrare și verificare înainte de conectarea tunelului, rulează release-ul cu `VOLUNTRACK_CONNECT_TUNNEL=0`. Pentru calea publică, încarcă mai întâi tokenul tunelului dedicat, verifică Access și reia același release cu `VOLUNTRACK_CONNECT_TUNNEL=1`.

## Administratorul inițial

După verificarea accesului, titularul pornește o sesiune AWS Systems Manager Session Manager pe instanța EC2. Pentru staging folosește un cont de test pe care îl controlează și date de profil sintetice. Comanda solicită adresa și parola în sesiune, cu afișarea oprită. Pentru mediul de prezentare folosește aceeași procedură după promovare, cu numele containerului `voluntrack-primary-backend-1`.

```bash
sudo bash -c '
  set -euo pipefail
  read -rsp "Adresa administratorului: " IDENTITY_ADMIN_EMAIL
  printf "\n"
  read -rsp "Parola administratorului: " admin_secret
  printf "\n"
  export IDENTITY_ADMIN_EMAIL
  printf "%s\n" "$admin_secret" | docker exec -i -e IDENTITY_ADMIN_EMAIL \
    voluntrack-staging-backend-1 node dist/identity/bootstrap-admin.js
'
```

Inițializarea se face o singură dată pe mediu. După autentificare, verifică fluxurile cu conturi de test pentru coordonator și voluntar și păstrează adresele și parolele în afara dovezilor.

## Primary și retragerea staging

Primary rulează la [voluntrack.dev](https://voluntrack.dev) prin Cloudflare
Tunnel și folosește baza RDS proprie. Catalogul este public, iar aplicația
protejează zonele de cont și personal. Cheile, backupurile și bucketul R2
rămân în namespace-ul Primary. Pentru actualizarea hostului folosește
`deploy/aws/prepare-host.sh` cu un commit verificat. Scriptul descoperă
mediile din outputurile stackului. Verifică API-ul, containerul, timerul
de backup și HTTPS cu o sesiune nouă după orice schimbare.

Staging este documentat mai jos ca evidență istorică. Starea CloudFormation
este `WithStaging=no`. Hostul comun și resursele Primary rămân active.
Pentru o probă PITR folosește o instanță privată, cu alt nume, fără
aplicație conectată, în subnetul RDS aprobat. Verifică migrările și
datele așteptate, aplică jurnalul și izolează livrările. Șterge clona
după validare și consemnează RPO și RTO. [Rezultatele testelor](acceptance.md#primary--1-decembrie-2026)

## Testarea personală din runda staging

1. În runda staging deschideam `staging.voluntrack.dev` și autentifică-te în Cloudflare Access cu adresa permisă. Folosește aceeași politică pe calculator și pe telefon.
2. În AWS Parameter Store, deschide `/voluntrack-demo/staging/personal-test` și afișează valoarea decriptată. Câmpurile `coordinator` și `volunteer` conțin conturile sintetice. Deschide „Prezență sintetică de staging” ca responsabil de tură pe calculator. Într-o sesiune separată pe telefon, intră ca voluntar în „Programul meu”, pornește camera, scanează codul și înregistrează prezența. Confirmă a doua parte a probei din ecranul coordonatorului. Folosește intervalul activ comunicat la pregătirea datelor.
3. Pentru Resend, înregistrează un voluntar cu o adresă de test pe care o controlezi și urmează linkul din mesajul expediat de `noreply@mail.voluntrack.dev`. Din contul de administrator, trimite și invitația de coordonator către o adresă de test distinctă și verifică activarea din inbox.
4. Cu administratorul verifică statisticile și administrarea imaginilor. Imaginea încărcată ca ciornă devine disponibilă prin aplicație după publicare și dispare după ștergere. Folosește doar imagini și profiluri sintetice, iar pentru documente urmărește marcajul „DEMONSTRAȚIE”. Revocă accesul conturilor sintetice și elimină parametrul temporar după încheierea verificărilor.

## Probe și oprire

Înainte de promovare, păstrează dovezile redactate ale primirii emailurilor, încărcării și ștergerii imaginilor, scanării cu telefoane reale, documentelor PDF, autorizării, actualizării și restaurării. Pentru o revenire de aplicație verifică compatibilitatea schemei cu digestul anterior. Pentru restaurare folosește procedura izolată și checkpointul independent înainte de deschiderea traficului. [Procedura de restaurare](../privacy/restore.md) · [Controale de cost](cost-controls.md)

La proba sintetică din Stockholm, copia S3 a restaurat ambele înregistrări într-un PostgreSQL izolat fără rețea. Rejocul jurnalului din S3 a reaplicat ștergerea înregistrării vizate. Decalajul până la incidentul simulat a fost de 97 de secunde, iar restaurarea și verificarea copiei au durat 6 secunde. Latența p95 la endpointul de readiness a fost de 11 ms în repaus și 18 ms în timpul copiei, cu 20 și 47 de mostre. RDS păstrează o zi de PITR nativ. AWS a refuzat instanța suplimentară de restaurare cu `InstanceQuotaExceeded`. Titularul a aprobat efectuarea probei PITR native după publicarea și validarea mediului Primary și după dezafectarea stagingului, pentru a elibera un slot în planul Free. [Restaurare RDS la un punct în timp](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html)

La dezafectare oprește rutele și timerele, revocă accesul și verifică inventarul de copii. Predă asociației evidențele cu retenție legală înainte de eliminarea celorlalte resurse. Șterge separat obiectele S3 și R2, backupurile și snapshoturile temporare, parametrii SecureString și configurările Cloudflare/Resend dedicate. Verifică resursele CloudFormation, stocarea reziduală și factura după eliminarea stackului. Stabilește data după calendarul efectiv și politica GDPR.

## Runda de retestare Staging

Evenimentul „Atelier comunitar · demonstrație Staging” este separat de „Trenulețul Moșului” și de evenimentele primei runde. Runda a folosit hostname-ul `staging.voluntrack.dev` prin Cloudflare Access. Pentru rolurile simultane deschide profiluri separate de browser. Pe telefon, autorizează camera în browser după autentificarea prin Access. Administratorul titular își folosește contul inițial.

Scriptul operatorului creează un parametru SecureString Standard `/voluntrack-demo/staging/demo-tests/<rundă>` pentru `organizer`, `coordinator`, `scanner`, `longShift`, `history`, `applicant`, `unverified`, `pending` și `occupied`. Fiecare intrare conține `email` și `password` și folosește o adresă din `example.invalid` și o parolă aleatorie distinctă. Titularul accesează valorile direct în SSM. Pentru o rundă nouă alege un identificator distinct, cu maximum 32 de litere mici, cifre și cratime, și pornește pregătirea cu puțin înainte de testul mobil.

Din checkout-ul aprobat, cu profilul AWS temporar, operatorul rulează `bash deploy/aws/prepare-staging-demo.sh <rundă> --preview` și confirmă că ferestrele active acoperă testarea. Apoi rulează aceeași comandă cu `--apply`. Scriptul refuză alte medii și ferestre active cu mai puțin de zece minute rămase. Raportul afișează doar identificatorul evenimentului și datele UTC ale turelor. Repetarea unei runde păstrează intervalele și rezultatele deja înregistrate. O rundă nouă adaugă ture și conturi noi în același eveniment demonstrativ, păstrând istoricul. Folosește datele ultimei runde pentru a alege turele din interfață.

### Ordinea verificărilor personale

| Conturi | Acțiune | Rezultat așteptat |
|---|---|---|
| Administrator și adrese de test aflate sub controlul titularului | Invită un coordonator, deschide pagina de activare pe desktop și pe mobil și alege parola. Reia URL-ul inițial. Înregistrează un voluntar și urmează linkul de verificare. Cere resetarea parolei și testează linkul din nou după utilizare. | Emailurile sunt livrate prin Resend. Activarea, verificarea și resetarea cer parola și confirmarea numai pentru un link valid. Stările folosit, expirat și invalid au mesaje distincte. Schimbarea parolei revocă sesiunile existente. Lista de personal reflectă activarea fără reîncărcare. |
| Voluntar nou și administrator ori `organizer` | Autentifică voluntarul într-un profil de browser separat. Verifică mesajul imediat, catalogul, butonul de înscriere și accesul la mesagerie. Aprobă contul din „Utilizatori”. Deschide „Mesaje” → „Notificări”. Verifică inboxul de email pentru adresa controlată. | În așteptare, contul poate vedea catalogul. După aprobare mesajul dispare, contul iese din coadă, înscrierea devine disponibilă și sosesc o notificare proprie și un email tranzacțional. Confirmă citirea din aplicație. Pentru contul `pending` verifică notificarea în aplicație. |
| Administrator, `organizer` și `coordinator` | Verifică eticheta rolului din „Profil”. Administratorul creează o ciornă separată în „Gestionare”, adaugă o locație, modifică descrierea, configurează roluri și ture și atribuie un coordonator. Verifică în ambele sesiuni ce operații sunt disponibile. | Rolurile globale rămân cele trei aprobate. Responsabilitatea „Organizator” apare pentru delegarea activă în eveniment. Coordonatorul vede numai evenimentele atribuite și acțiunile din domeniul său. Conturile cu acces autorizat pot citi emailul în detaliile voluntarului. |
| `applicant`, `unverified`, `occupied`, `coordinator` | Deschide evenimentul demonstrativ, apoi „Solicitări și repartizări”. Propune o poziție viitoare disponibilă pentru `applicant`, acceptă din „Programul meu” și verifică lista coordonatorului. Încearcă poziția plină, una suprapusă cu o repartizare proprie și confirmarea contului neverificat. Deschide și refuză o propunere separată. | Solicitarea și propunerea apar în cele două sesiuni. Acceptarea confirmă locul. Capacitatea, suprapunerea și verificarea identității declanșează mesaje specifice. Refuzul păstrează istoricul, iar fluxul rămâne disponibil conform contractului. |
| `scanner`, `longShift`, `coordinator` | În „Prezență” selectează una dintre turele active și afișează QR-ul pe calculator. Scanează de pe telefon din „Programul meu”, confirmă prezența în sesiunea coordonatorului, începe și termină pauza, apoi scanează pentru plecare. Repetă citirea după reconectare și verifică separat tura de minimum patru ore. | Cele două sesiuni prezintă distinct „Tură activă” și starea voluntarului, inclusiv confirmarea explicită, pauza și plecarea. Schimbările apar fără refresh. Pontajul păstrează intervalele și scade pauza din orele validate. |
| `history`, `coordinator`, administrator | Deschide turele finalizate, revizuiește excepția de pontaj și consemnează o corecție motivată. Verifică orele din contul `history`. Emite și descarcă adeverința prin fluxul disponibil în Staging. | Corecția păstrează scanările și istoricul. Orele validate corespund intervalelor și pauzelor, iar PDF-ul deschis poartă marcajul „DEMONSTRAȚIE”. |
| `scanner`, `coordinator`, administrator | Schimbă mesaje în firul demonstrativ, verifică indicatorul de citire și reia sesiunea după o întrerupere. Încarcă o imagine test, public-o, deschide-o din catalog și șterge-o. Rulează raportul pentru date demonstrative. | Mesajele și citirea se sincronizează. Imaginea devine vizibilă după publicare și dispare din aplicație după ștergere. Datele demonstrative pot fi filtrate separat. |
| Toate rolurile | Verifică „Ține-mă minte” implicit debifată, închiderea browserului într-un profil fără restaurarea sesiunii, opțiunea activată, logoutul și redirectul din `/login` după autentificare. Repetă pe mobil și desktop în Light Mode și Dark Mode. | Sesiunea obișnuită are cookie de browser. Cea persistentă păstrează limitele existente. Logoutul și revocarea funcționează, redirectul urmărește rolul, iar linkurile de activare și resetare rămân accesibile. |

### Evidența primei runde

Titularul a confirmat Access, configurarea administratorului, autentificarea celor trei roluri, livrarea emailurilor de invitație, verificare și resetare, activarea coordonatorului, înregistrarea și aprobarea, blocarea înscrierii înainte de aprobare, transmiterea solicitării, camera de telefon, scanarea QR și comutarea butonului de pauză. A raportat afișarea stărilor de prezență, sincronizarea, motivul respingerii repartizării și revenirea formularelor după consumarea linkurilor pentru remediere și retestare.

Investigația a găsit intervalul de prezență confirmat, cu plecarea și pauza înregistrate, în timp ce pontajul era încă deschis. Solicitarea raportată viza o poziție dintr-o tură deja începută cu o oră înainte. Baza conținea câte un token consumat pentru verificare, resetare și activare și nu avea grupuri duplicate de adrese normalizate. Conturile provin din probele de QR și restaurare, inițializarea administratorului, invitația de personal și înregistrarea voluntarului. Datele probei rămân disponibile pentru comparație.

### Revizia de referință din 1 decembrie 2026

Staging a rulat revizia `afa0ddd` înaintea remedierilor de acceptare. PR #14 a
rămas în draft. Probele din acea rundă au confirmat migrarea, TLS și filtrarea
rutelor OpenAPI la origine, autentificarea sintetică, restricțiile de rol, QR-ul
semnat, SSE, încărcarea și citirea copertei R2, cele două PDF-uri demonstrative
și acceptarea emailului de aprobare de către Resend pentru adresa de test.
Restaurarea făcută după migrare a durat 6 secunde și a verificat rejocul
ștergerilor și izolarea trimiterilor în așteptare. Proba precedentă a măsurat
RPO de 97 de secunde și 480 de secunde între punctele de backup. Rezultatele
aparțin acelei revizii. [Verificările PR](https://github.com/Spanu1629/platforma-voluntariat/pull/14/checks)

Runda sintetică existentă se numește `retest-1201a`. Ferestrele active de
prezență din acea rundă au expirat. Păstrează rezultatele ei și pornește o
rundă distinctă prin scriptul descris mai sus. Accesul browserului prin
Cloudflare și sesiunea CLI AWS au autentificări separate. Ruta dedicată
staging păstrează validarea certificatului de origine, iar politica
`VolunTrack Testers` folosește un cod unic și o sesiune de 24 de ore.

Titularul a aprobat promovarea, integrarea în `main` și dezafectarea
staging la 1 decembrie 2026. Integrarea și dezafectarea urmează validării Primary. Testul PITR nativ urmează după validarea Primary și
dezafectarea staging. Fereastra de 30 de zile este de buget, iar data
dezafectării se stabilește separat.

### Retestare după rollout

Staging a rulat ultima dată cu `1dc517a`. Runda sintetică `retest-1201b` și probele
distincte pentru concurență și expirare sunt consemnate în raport. Copia
de după migrare a fost restaurată într-un PostgreSQL izolat. Titularul a
acceptat staging și a aprobat promovarea în Primary.
[Raport și dovezi](acceptance.md#revizia-publicată-1dc517a)
