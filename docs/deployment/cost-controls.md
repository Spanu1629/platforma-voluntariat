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

Înainte de testarea online și apoi cel puțin zilnic, operatorul compară consumul din Cloudflare R2 și Resend cu registrul din PostgreSQL. Rulează scriptul provider-check.sh pe host prin SSM. Pentru R2, transmite octeții stocați și totalurile operațiilor A și B. Pentru Resend, transmite totalurile folosite în ferestrele zilnică și lunară. Valorile se rezervă suplimentar pentru a acoperi întârzierile și accesul exterior registrului. Verificarea rămâne validă cel mult 24 de ore. Pragul preventiv propus pentru alertă este 80% din plafonul intern. [Metrici R2](https://developers.cloudflare.com/r2/platform/metrics-analytics/) · [Consum Resend](https://resend.com/changelog/account-usage-api)

Verifică zilnic soldul și data expirării în AWS Settings. Fereastra de 30 de zile este bugetară. Înainte de provisioning, scriptul verifică cel puțin 60 USD de credite și un Free Plan activ cu minimum 35 de zile rămase. Analizează și costul stocării backupurilor, traficului, logurilor și artefactelor. Orice extindere în afara creditelor așteaptă aprobarea titularului. [AWS Free Tier](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html)

Datele de facturare ale furnizorilor pot întârzia. Utilizarea din afara aplicației, un token compromis, resursele create manual și tarifele modificate rămân riscuri. Tokenurile R2 se limitează pe bucket, iar cheile Resend permit numai trimitere. Titularul analizează consumul neobișnuit, retrage cheia afectată și suspendă accesul până la reconciliere. [Facturare Cloudflare](https://developers.cloudflare.com/billing/understand/usage-based-billing/)

## Copii și restaurare

RDS folosește o zi de backup nativ și PITR. Copiile logice PostgreSQL se transmit prin TLS direct către S3 privat și se criptează la stocare. Un timer încearcă o copie la opt minute, iar un prag de șapte minute oprește o execuție rămasă în urmă. Fiecare copie completă are un marcaj separat și expiră după șapte zile. Jurnalul minim de ștergeri are un prefix independent și aceeași expirare pentru proba sintetică. Timpul dintre punctele confirmate, impactul asupra aplicației și obiectivele de recuperare se măsoară în probele reale. La restaurare se aplică [procedura GDPR](../privacy/restore.md) înainte de reconectarea la trafic, date R2 sau email.
