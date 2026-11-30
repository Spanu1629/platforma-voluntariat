# Retenție și restaurare PostgreSQL

Responsabilul operațional este asociația. Folosește conturi distincte pentru migrare, aplicație și operațiile de backup. Pentru pilot, înregistrează `PRIVACY_PILOT_EVALUATED_ON` cu data evaluării, numai pe baza demonstrativă separată. La scadență verifică eliminarea conturilor voluntarilor, coordonatorilor și administratorilor pilotului și aplică aceeași scadență copiilor. Oprește serviciile și retrage credențialele pilotului după terminarea verificării. PostgreSQL gestionează scadențele pe baza datelor sursă. Monitorizează erorile jobului și cel mai vechi cont închis sau dosar scadent. Investighează înainte ca ștergerea unui cont să depășească 30 de zile. Administratorul completează datele de încetare lipsă în evidența curentă sau arhivată, din registrul asociației. Un termen legal documentat poate extinde retenția numai pentru evidența căreia i se aplică. Păstrează separat temeiul, responsabilul și revizuirea.

## Inventarul copiilor

- Înregistrează contul, regiunea, criptarea, cheile, accesul, scadențele și destinațiile pentru RDS PITR, snapshoturi manuale, AWS Backup, standby, exporturi și copii temporare. Folosește o perioadă suficientă pentru recuperare, compatibilă cu termenul aprobat și excepțiile documentate.
- Copiază incremental jurnalul minim `PrivacyErasure` într-o destinație restricționată și criptată, independentă de instanța restaurată. Înregistrează checkpointul, confirmarea de primire și întârzierile. Nu exporta profiluri, adrese de email ori PDF-uri în jurnal. Evidențele legale păstrate și prelungirile documentate au propriul backup restricționat, aliniat retenției lor.
- Verifică preexistența stocării foto dedicate. Oprește workerul vechi, inventariază și elimină materialele dedicate, inclusiv stocări și copii vechi aplicabile. Un administrator PostgreSQL retrage credențialele și elimină rolul vechi dacă acesta există. Dovezile se consemnează fără datele actelor. R2 editorial rămâne în inventarul propriu.

## Restaurare controlată

1. Restaurează într-o rețea izolată fără trafic, CDN sau email. Asigură-te că versiunea schemei include migrarea GDPR.
2. Identifică intervalul dintre checkpointul restaurat și ultimul checkpoint confirmat. Inventariază modificările termenelor și excepțiile ulterioare. Recuperează evidențele legale create în interval prin copia lor controlată și verifică integritatea.
3. Ca proprietar de migrare desemnat, încarcă într-o tabelă temporară intrările verificate ale jurnalului, în ordinea momentului, și reaplică-le cu `public.privacy_replay_erasure(scope, subject_id, event_id, erased_at)`. `ACCOUNT` șterge profilul și protejează evidențele legale, `ATTENDANCE` reaplică ștergerea evidenței unui voluntar pentru un eveniment, iar `ARCHIVE` elimină arhiva identificată, iar `THREAD` reaplică ștergerea unui fir privat. Rulează și `public.messaging_retention_tick()` pentru scadențele care au trecut între timp. Funcția de replay nu este executabilă din rolul aplicației. Revizuiește discrepanțele față de termenele și excepțiile verificate înainte de commit.
4. Rulează procesarea categoriilor scadente. Verifică independent dispariția datelor șterse, păstrarea arhivelor relevante, lipsa artefactelor foto, rolurile, pornirea joburilor și accesul autorizat. Înregistrează momentul, checkpointurile, categoriile și rezultatele fără date personale în jurnalul de verificare.
5. Redeschide traficul după reconciliere și stabilește scadența instanței izolate, a exporturilor intermediare și a copiilor. Dacă lipsesc checkpointuri ori dovezi, păstrează instanța izolată până la reconciliere.

Suita locală creează o copie sintetică înaintea ștergerii, aplică jurnalul de două ori pe o bază distinctă și validează ștergerea profilului și păstrarea unei singure arhive. Separarea și alimentarea jurnalului independent pe conturile RDS reale fac parte din probele de staging. [Restaurare RDS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html) · [Retenția copiilor RDS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.BackupRetention.html)

## Upgrade al unei baze cu date vechi

Pe o bază verificată ca fiind dedicată pilotului, proprietarul migrărilor consemnează inventarul și execută `SELECT public.privacy_classify_existing_pilot();` după migrare și înainte de activarea jobului pilot. Procedura respinge bazele cu emiteri oficiale. Bazele operaționale păstrează clasificarea normală.

Pentru eventuale emiteri din rendererul 1, inventariază numerele și ID-urile înainte de retragerea configurației vechi. PDF-urile originale rămân în arhiva privată a asociației, unde pot include semnături sau identificatori naționali. Migrarea păstrează evidența emiterii, anulării și reemiterii, iar clientul primește indicatorul `legacyOfficial` pentru îndrumarea către asociație. Un exemplar indisponibil este consemnat ca atare de asociație. O eventuală emitere nouă folosește fluxul curent și un număr nou.
