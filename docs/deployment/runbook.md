# Operarea mediului sintetic VolunTrack

1. Verifică în AWS Settings regiunea Stockholm, Free Plan, soldul și data expirării. Autentifică profilul local în browser. Rulează `bash deploy/aws/provision.sh` cu AWS CLI pe acel profil. Comanda verifică bugetul și folosește exclusiv regiunea și stackul aprobate.
2. În Cloudflare folosește bucketurile R2 private Standard cu jurisdicție UE. Stochează chei limitate la bucket și chei Resend de trimitere separate în Parameter Store Standard, sub căile descrise mai jos. Introdu credențialele direct în consola furnizorului ori Parameter Store. Parolele bazei și secretele de sesiune se generează cu scriptul de pregătire.
3. Din checkout-ul revizuit, rulează `bash deploy/aws/prepare-host.sh <SHA>`. Comanda verifică starea stackului, pregătește hostul și bazele prin SSM și verifică arhiva de configurare prin SHA-256. Rulează verificarea de cotă în fiecare cont extern înainte de conectarea aplicației.
4. Construiește și verifică imaginile OCI cu workflow-ul Deployment checks and release images. Verifică SHA256SUMS, metadatele și fișierele din toate straturile OCI cu Gitleaks. În sesiunea AWS temporară, publică imaginile în ECR privat cu `publish-images.py`. Scriptul eliberează digesturile după finalizarea scanării ECR Basic, în absența constatărilor Critical și High. Transmite aceleași digesturi scriptului release.sh. Comanda rulează migratorul și verifică API-ul. Când se cere tunelul, verifică readiness prin interfața locală a conectorului. Oprește conectorul dacă acesta nu reușește să se conecteze.
5. Creează un tunel dedicat fiecărui mediu. Ruta către origine este HTTPS la edge:443, cu numele public al mediului și CA-ul public al Caddy la /origin/root.crt. Volumul comun cu tunelul conține numai certificatul public. Activează verificarea certificatului. În configurarea CDN permite cache doar pe /assets/ și adaugă bypass pentru /api/. Verifică în browser certificatul public, camera și streamurile SSE înainte de promovare.
6. În SNS, confirmă subscrierea operatorului la topicul stackului. Instalează unitățile din deploy/systemd și activează timerul de backup după prima migrare pentru fiecare bază în uz. Rulează o copie imediat. Confirmă restaurarea S3 într-un PostgreSQL izolat, rejocul ștergerilor, absența retrimiterii emailurilor și reconcilierea cu R2. Proba PITR nativă are loc după validarea mediului Primary și dezafectarea stagingului. Consemnează RPO și RTO măsurate pentru fiecare probă.

## Parametri manuali

Prefixul este /voluntrack-demo. Parametrii staging și primary primesc fiecare valorile r2-access-key, r2-secret, resend și tunnel ca SecureString Standard. Calea config/r2-endpoint primește endpointul S3 UE ca String Standard. Valorile reale rămân în Parameter Store și runtime.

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

## Testarea personală în staging

1. Deschide [VolunTrack Staging](https://staging.voluntrack.dev) și autentifică-te în Cloudflare Access cu adresa permisă. Folosește aceeași politică pe calculator și pe telefon.
2. În AWS Parameter Store, deschide `/voluntrack-demo/staging/personal-test` și afișează valoarea decriptată. Câmpurile `coordinator` și `volunteer` conțin conturile sintetice. Deschide „Prezență sintetică de staging” ca responsabil de tură pe calculator. Într-o sesiune separată pe telefon, intră ca voluntar în „Programul meu”, pornește camera, scanează codul și înregistrează prezența. Confirmă a doua parte a probei din ecranul coordonatorului. Folosește intervalul activ comunicat la pregătirea datelor.
3. Pentru Resend, înregistrează un voluntar cu o adresă de test pe care o controlezi și urmează linkul din mesajul expediat de `noreply@mail.voluntrack.dev`. Din contul de administrator, trimite și invitația de coordonator către o adresă de test distinctă și verifică activarea din inbox.
4. Cu administratorul verifică statisticile și administrarea imaginilor. Imaginea încărcată ca ciornă devine disponibilă prin aplicație după publicare și dispare după ștergere. Folosește doar imagini și profiluri sintetice, iar pentru documente urmărește marcajul „DEMONSTRAȚIE”. Revocă accesul conturilor sintetice și elimină parametrul temporar după încheierea verificărilor.

## Probe și oprire

Înainte de promovare, păstrează dovezile redactate ale primirii emailurilor, încărcării și ștergerii imaginilor, scanării cu telefoane reale, documentelor PDF, autorizării, actualizării și restaurării. Pentru o revenire de aplicație verifică compatibilitatea schemei cu digestul anterior. Pentru restaurare folosește procedura izolată și checkpointul independent înainte de deschiderea traficului. [Procedura de restaurare](../privacy/restore.md) · [Controale de cost](cost-controls.md)

La proba sintetică din Stockholm, copia S3 a restaurat ambele înregistrări într-un PostgreSQL izolat fără rețea. Rejocul jurnalului din S3 a reaplicat ștergerea înregistrării vizate. Decalajul până la incidentul simulat a fost de 97 de secunde, iar restaurarea și verificarea copiei au durat 6 secunde. Latența p95 la endpointul de readiness a fost de 11 ms în repaus și 18 ms în timpul copiei, cu 20 și 47 de mostre. RDS păstrează o zi de PITR nativ. AWS a refuzat instanța suplimentară de restaurare cu `InstanceQuotaExceeded`. Titularul a aprobat efectuarea probei PITR native după publicarea și validarea mediului Primary și după dezafectarea stagingului, pentru a elibera un slot în planul Free. [Restaurare RDS la un punct în timp](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html)

La dezafectare oprește rutele și timerele, revocă accesul și verifică inventarul de copii. Predă asociației evidențele cu retenție legală înainte de eliminarea celorlalte resurse. Șterge separat obiectele S3 și R2, backupurile și snapshoturile temporare, parametrii SecureString și configurările Cloudflare/Resend dedicate. Verifică resursele CloudFormation, stocarea reziduală și factura după eliminarea stackului. Stabilește data după calendarul efectiv și politica GDPR.
