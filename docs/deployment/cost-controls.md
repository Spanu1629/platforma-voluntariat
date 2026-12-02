# Controlul consumului VolunTrack

## Contorizare comună

Staging și prezentarea au baze de aplicație și chei distincte. Toate apelurile R2 și Resend făcute cu conturile VolunTrack folosesc aceeași bază de cote PostgreSQL, cu roluri separate pe mediu. Funcția SQL rezervă consumul înainte de apelul extern și serializează verificarea pe furnizor. Fiecare încercare la furnizor consumă o unitate. Un rezultat ambiguu menține rezervarea. Pentru PUT, octeții per obiect se rezervă o singură dată. Eliberarea are loc după confirmarea ștergerii din R2. Mediile restaurate se conectează la registrul activ după reconciliere.

| Contor | Limită inițială |
|---|---:|
| Stocare R2 în toate bucketurile VolunTrack | 6 GB în total |
| Operații R2 A / B | 500.000 / 5.000.000 în fereastra conservatoare de 33 de zile |
| Ștergeri R2 | 100.000 în aceeași fereastră |
| Mesaje Resend | 80 în fereastra de 25 de ore și 2.400 în fereastra de 33 de zile |
| Anunțuri Resend | 50 în fereastra scurtă și 1.500 în fereastra lungă. Verificarea, recuperarea și activarea personalului pot folosi restul cotei partajate. |

Limitele aprobate pe organizație și procesarea WebP din D-050 rămân aplicabile. Citirile publice de imagini au un plafon per IP de 240 în cinci minute. Cererile de email neautentificate au un plafon per IP de 60 în 15 minute. Contorizarea păstrează o derivare HMAC a adresei și curăță ferestrele vechi. Atingerea plafonului produce HTTP 429 la endpointurile vizate. Dacă registrul sau observația furnizorului este indisponibilă, operațiile cu cost potențial se opresc. Emailurile în așteptare folosesc joburile existente.

## Verificarea consumului raportat

Verificarea furnizorului rămâne validă 24 de ore. Colectorul încearcă o
observație nouă la 12 ore, cu ocazii de reîncercare la patru ore. El folosește
Cloudflare GraphQL Analytics și Resend GET /usage. Instalarea pornește cu
ambii furnizori dezactivați. Modul `observe` păstrează o probă locală fără să
scrie în registru. Modul `apply` înregistrează numai o observație completă și
validă, prin tranzacția folosită de operator. La timeout, date vechi, fereastră
parțială, eșantionare detectabilă sau consum în scădere fără o explicație
verificabilă, registrul păstrează rezerva și termenul existente. Dacă o
reconciliere manuală mai nouă a mărit rezerva, colectorul o păstrează și cere o
nouă observație.

R2 verifică inventarul bucketurilor contului, fereastra mobilă a registrului
în două interogări și limitele de încredere returnate pentru operații.
Operațiile necunoscute sunt acoperite de ambele rezerve. Pentru stocare
folosește ultimul instantaneu al fiecărui bucket, cu octeții de conținut și
metadate. Resend verifică limitele planului Free și citește valorile
`resets_at` ale răspunsului. Totalurile furnizorului se adaugă la rezervările
existente, inclusiv atunci când o parte din consum a fost deja contorizată
local. [Metrici R2](https://developers.cloudflare.com/r2/platform/metrics-analytics/) ·
[Clasificarea R2](https://developers.cloudflare.com/r2/pricing/) ·
[Consum Resend](https://resend.com/docs/api-reference/usage/retrieve-usage)

Monitorul continuă să ruleze la 15 minute. Trimite un mesaj informativ pentru
verificările care expiră în cel mult două ore și așteaptă minimum 24 de ore
de la ultima publicare reușită. O verificare lipsă sau expirată trimite o
alertă la prima detectare pentru fiecare furnizor. Pragul preventiv de 80%,
erorile registrului, creditele AWS și backupurile sunt evaluate la fiecare
rulare. Intervalul informativ și alertele de expirare se păstrează pe discul
hostului la restart. Dacă SNS acceptă publicarea chiar înaintea unei opriri
bruște, mesajul poate reapărea la reluare înainte de salvarea marcajului.

#### Activare pe host

1. După aprobarea actualizării stackului, folosește outputul
   `QuotaMonitorRoleArn`. Rolul EC2 obișnuit are refuz explicit pentru citirea
   parametrilor de monitorizare. Rolul dedicat are acces la cele două nume de
   mai jos prin `ssm:GetParameter`. Confirmă politica IAM efectivă înainte de
   crearea secretelor. Verifică și faptul că din containerul backend nu se
   pot obține credențialele profilului EC2 prin IMDSv2. Accesul administratorilor
   autorizați ai hostului rămâne în domeniul de încredere al sistemului.
2. Introdu tokenul Cloudflare **Account Analytics Read**, limitat la cont,
   în `/<STACK_NAME>/monitor/cloudflare-analytics`. Introdu cheia Resend
   dedicată **full_access** în `/<STACK_NAME>/monitor/resend-usage`. Înlocuiește `<STACK_NAME>` cu numele stackului. Creează
   ambii parametri direct din consolă ca `SecureString` Standard cu
   `alias/aws/ssm`. Cheile Resend ale aplicației păstrează permisiunea
   `sending_access`. Nu copia aceste chei în fișierul de configurare, în
   argumentele comenzilor sau în jurnal.
3. Configurează în `/etc/voluntrack/provider-quota-monitor.conf`, accesibil
   doar operatorilor autorizați ai hostului, ARN-ul în
   `VOLUNTRACK_QUOTA_MONITOR_ROLE_ARN`. Pentru R2 setează
   `VOLUNTRACK_R2_QUOTA_BUCKETS` la lista separată prin spații a tuturor
   bucketurilor contului, cu prefixul jurisdicției folosit de Analytics
   (de exemplu `eu_`). Setează `VOLUNTRACK_R2_QUOTA_MODE` și
   `VOLUNTRACK_RESEND_QUOTA_MODE` la `observe`, apoi pornește separat
   `voluntrack-provider-collect@r2.service` și
   `voluntrack-provider-collect@resend.service`. Compară valorile agregate din
   jurnal cu panourile și cu evidența manuală. Confirmă că serviciul dedicat
   citește numai parametrii de monitorizare și că rolul EC2 obișnuit primește
   `AccessDenied` pentru ei. Verifică alocațiile gratuite AWS pentru trafic și
   KMS, precum și faptul că probele nu au modificat registrul.
4. După validare și aprobarea activării, setează `apply` doar pentru furnizorii
   validați. Activează instanțele respective ale
   `voluntrack-provider-collect@.timer` și rulează imediat serviciul respectiv.
   Confirmă noul termen din registru și următoarea rulare din systemd.
   Pentru revenire setează furnizorul la `off` și folosește procedura manuală.

#### Înregistrare manuală

Într-o sesiune SSM pe host, rulează `sudo bash /opt/voluntrack/deploy/scripts/provider-check.sh r2 OCTETI OPERATII_A OPERATII_B`
sau `sudo bash /opt/voluntrack/deploy/scripts/provider-check.sh resend ZI LUNA`.
Înlocuiește argumentele cu totalurile măsurate ca numere întregi. Folosește
această procedură când colectorul este oprit sau refuză o observație.

Verifică zilnic soldul și data expirării în AWS Settings. Fereastra de 30 de zile este bugetară. Înainte de provisioning, scriptul verifică cel puțin 60 USD de credite și un Free Plan activ cu minimum 35 de zile rămase. Analizează și costul stocării backupurilor, traficului, logurilor și artefactelor. Orice extindere în afara creditelor așteaptă aprobarea titularului. [AWS Free Tier](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html)

Datele de facturare ale furnizorilor pot întârzia. Utilizarea din afara aplicației, un token compromis, resursele create manual și tarifele modificate rămân riscuri. Tokenurile R2 folosite de aplicație se limitează pe bucket, iar cheile Resend ale aplicației permit numai trimitere. Titularul analizează consumul neobișnuit, retrage cheia afectată și suspendă accesul până la reconciliere. [Facturare Cloudflare](https://developers.cloudflare.com/billing/understand/usage-based-billing/)

## Copii și restaurare

RDS folosește o zi de backup nativ și PITR. Copiile logice PostgreSQL se transmit prin TLS direct către S3 privat și se criptează la stocare. Un timer încearcă o copie la opt minute, iar un prag de șapte minute oprește o execuție rămasă în urmă. Fiecare copie completă are un marcaj separat și expiră după șapte zile. Jurnalul minim de ștergeri are un prefix independent și aceeași expirare pentru proba sintetică. Timpul dintre punctele confirmate, impactul asupra aplicației și obiectivele de recuperare se măsoară în probele reale. La restaurare se aplică [procedura GDPR](../privacy/restore.md) înainte de reconectarea la trafic, date R2 sau email.
