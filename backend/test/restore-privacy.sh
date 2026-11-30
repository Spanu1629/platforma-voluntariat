#!/usr/bin/env bash
set -euo pipefail

# Called with the disposable test project's Compose function via its parent shell.
db() {
  compose exec -T db sh -c 'export PGPASSWORD="$POSTGRES_PASSWORD"; exec "$@"' sh "$@"
}
sql() {
  db psql --no-psqlrc -qAt -v ON_ERROR_STOP=1 -U voluntrack_bootstrap -d "$1"
}
verify_restore() (
  local_files="$(mktemp -d)"
  trap 'rm -rf -- "$local_files"' EXIT
  sql voluntrack <<'SQL'
INSERT INTO "IdentityAccount" (id, "organizationId", email, role, locale)
VALUES ('8b15d955-a7e7-4c94-a87a-0c7c6011cb59', 'voluntrack', 'fixture-restore@example.invalid', 'VOLUNTEER', 'ro');
INSERT INTO "IdentityProfile" ("accountId", "firstName")
VALUES ('8b15d955-a7e7-4c94-a87a-0c7c6011cb59', 'Sintetic');
INSERT INTO "PlanningEvent" (id, "organizationId")
VALUES ('692d0e88-e903-476f-b131-c8162deaf9f2', 'voluntrack');
INSERT INTO "AttendanceDocument" ("eventId", "accountId", confirmed, "contractNumber", "contractDate",
  "minorChecksConfirmed", "verifiedAt", "verifiedBy", "contractEndedOn")
VALUES ('692d0e88-e903-476f-b131-c8162deaf9f2', '8b15d955-a7e7-4c94-a87a-0c7c6011cb59', true,
  'SINT-RESTORE', CURRENT_DATE, false, CURRENT_TIMESTAMP, '77ac0ec3-47a7-492b-ab5b-a7c3e7e297df', CURRENT_DATE);
INSERT INTO "Announcement" (id, "organizationId", "operationId", digest, audiences, "recipientCount")
VALUES ('16580153-99c9-439b-9eb3-4b629f56965a', 'voluntrack', 'ab2e62fd-9b44-44fb-9c83-d4a2996ab473',
  'synthetic', ARRAY['ORGANIZATION'::"AnnouncementAudience"], 1);
INSERT INTO "AnnouncementRecipient" (id, "announcementId", "accountId", title, text)
VALUES ('0247b660-0125-4a4c-b06a-128d2dff4c35', '16580153-99c9-439b-9eb3-4b629f56965a',
  '8b15d955-a7e7-4c94-a87a-0c7c6011cb59', 'Sintetic', 'Fără date reale');
DO $$
BEGIN
  IF has_function_privilege('voluntrack_app', 'public.messaging_prepare_restore()', 'EXECUTE') THEN
    RAISE EXCEPTION 'The application role must not prepare a restored database.';
  END IF;
END $$;
SQL
  db pg_dump --no-owner --no-privileges -U voluntrack_bootstrap -d voluntrack >"$local_files/snapshot.sql"

  sql voluntrack <<'SQL'
UPDATE "AnnouncementRecipient" SET "emailState" = 'SENT', "firstAttemptAt" = CURRENT_TIMESTAMP
WHERE id = '0247b660-0125-4a4c-b06a-128d2dff4c35';
UPDATE "IdentityAccount" SET "closedAt" = CURRENT_TIMESTAMP - INTERVAL '31 days',
  "disabledAt" = CURRENT_TIMESTAMP - INTERVAL '31 days' WHERE id = '8b15d955-a7e7-4c94-a87a-0c7c6011cb59';
SELECT privacy_retention_tick('ACCOUNT');
SQL
  sql voluntrack >"$local_files/erasures.csv" <<'SQL'
COPY (
  SELECT scope, "subjectId", "eventId", "erasedAt" FROM "PrivacyErasure"
  WHERE "subjectId" = '8b15d955-a7e7-4c94-a87a-0c7c6011cb59'
) TO STDOUT WITH (FORMAT csv);
SQL
  test "$(wc -l <"$local_files/erasures.csv")" -eq 1
  db createdb -U voluntrack_bootstrap voluntrack_restore_test
  sql voluntrack_restore_test <"$local_files/snapshot.sql" >/dev/null
  test "$(sql voluntrack_restore_test <<'SQL'
SELECT count(*) FROM "IdentityAccount" WHERE email = 'fixture-restore@example.invalid';
SQL
)" -eq 1
  {
    cat <<'SQL'
BEGIN;
CREATE TEMP TABLE erasures (scope text, subject uuid, event_id uuid, erased_at timestamptz);
COPY erasures FROM STDIN WITH (FORMAT csv);
SQL
    cat "$local_files/erasures.csv"
    cat <<'SQL'
\.
SELECT public.messaging_prepare_restore();
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "AnnouncementRecipient" WHERE id = '0247b660-0125-4a4c-b06a-128d2dff4c35'
      AND "emailState" = 'REVIEW' AND "firstAttemptAt" IS NULL) THEN
    RAISE EXCEPTION 'Restored pending deliveries must be moved to review, even without a recorded attempt.';
  END IF;
END $$;
SELECT public.privacy_replay_erasure(scope, subject, event_id, erased_at) FROM erasures;
SELECT public.privacy_replay_erasure(scope, subject, event_id, erased_at) FROM erasures;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "IdentityAccount" WHERE email = 'fixture-restore@example.invalid')
    OR EXISTS (SELECT 1 FROM "IdentityProfile" WHERE "accountId" = '8b15d955-a7e7-4c94-a87a-0c7c6011cb59')
    OR (SELECT count(*) FROM "PrivacyArchive" WHERE "eventId" = '692d0e88-e903-476f-b131-c8162deaf9f2'
      AND evidence->'contract'->>'contractNumber' = 'SINT-RESTORE') <> 1 THEN
    RAISE EXCEPTION 'Erasure replay must preserve only one lawful archive and remove the restored profile.';
  END IF;
END $$;
COMMIT;
SQL
  } | sql voluntrack_restore_test >/dev/null
  sql voluntrack_restore_test >/dev/null <<'SQL'
DO $$
BEGIN
  IF public.privacy_retire_pilot(CURRENT_DATE - 31) THEN
    RAISE EXCEPTION 'A regular database cannot be retired as a pilot.';
  END IF;
END $$;
SQL
  db createdb -U voluntrack_bootstrap voluntrack_pilot_test
  db pg_dump --schema-only --no-owner --no-privileges -U voluntrack_bootstrap -d voluntrack |
    sql voluntrack_pilot_test >/dev/null
  sql voluntrack_pilot_test >/dev/null <<'SQL'
INSERT INTO "IdentityAccount" (id, "organizationId", email, role, locale)
VALUES ('8b15d955-a7e7-4c94-a87a-0c7c6011cb59', 'voluntrack', 'fixture-pilot@example.invalid', 'VOLUNTEER', 'ro'),
  ('115220db-6bdc-4f91-8f01-62a6b920c351', 'voluntrack', 'fixture-staff@example.invalid', 'COORDINATOR', 'ro'),
  ('26a9cd50-a7ed-4f4f-b7f8-05289560b929', 'voluntrack', 'fixture-admin@example.invalid', 'ADMIN', 'ro');
INSERT INTO "PlanningEvent" (id, "organizationId")
VALUES ('692d0e88-e903-476f-b131-c8162deaf9f2', 'voluntrack');
SELECT public.privacy_classify_existing_pilot();
DO $$
BEGIN
  IF public.privacy_retire_pilot((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Bucharest')::date - 29) THEN
    RAISE EXCEPTION 'Pilot records were retired ahead of the approved window.';
  END IF;
  IF NOT public.privacy_retire_pilot((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Bucharest')::date - 30) THEN
    RAISE EXCEPTION 'The isolated pilot did not start retirement at its deadline.';
  END IF;
  WHILE public.privacy_retire_pilot((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Bucharest')::date - 30) LOOP
    NULL;
  END LOOP;
  IF EXISTS (SELECT 1 FROM "IdentityAccount") THEN
    RAISE EXCEPTION 'The isolated pilot retained personal data after its deadline.';
  END IF;
END $$;
SQL
  printf 'Pilot erasure ran only for the dedicated demonstration database.\n'
  printf 'Restored pending announcement deliveries were quarantined for manual review.\n'
  printf 'Restoration replay removed the recovered profile and preserved one lawful archive.\n'
)

verify_upgrade() {
  db createdb -U voluntrack_bootstrap -O voluntrack_migrator voluntrack_upgrade_test
  sql voluntrack_upgrade_test <<'SQL'
CREATE ROLE voluntrack_documents_worker NOLOGIN;
REVOKE CONNECT ON DATABASE voluntrack_upgrade_test FROM PUBLIC;
GRANT CONNECT ON DATABASE voluntrack_upgrade_test TO voluntrack_documents_worker;
REVOKE USAGE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO voluntrack_documents_worker;
SQL
  {
    printf '%s\n' 'SET ROLE voluntrack_migrator;'
    for migration in backend/prisma/migrations/2026*/migration.sql; do
      case "$migration" in
        *20261130010000_gdpr_documents/*) break ;;
      esac
      cat "$migration"
    done
    cat <<'SQL'
INSERT INTO "IdentityAccount" (id, "organizationId", email, role, locale)
VALUES ('8b15d955-a7e7-4c94-a87a-0c7c6011cb59', 'voluntrack', 'fixture-upgrade@example.invalid', 'VOLUNTEER', 'ro');
INSERT INTO "VolunteerIdentityVerification" ("accountId", result, "verifiedAt", "verifierId")
VALUES ('8b15d955-a7e7-4c94-a87a-0c7c6011cb59', 'VERIFIED', CURRENT_TIMESTAMP, '77ac0ec3-47a7-492b-ab5b-a7c3e7e297df');
SQL
  } | sql voluntrack_upgrade_test >/dev/null
  sql voluntrack_upgrade_test >/dev/null <<'SQL'
INSERT INTO "PlanningEvent" (id, "organizationId")
VALUES ('692d0e88-e903-476f-b131-c8162deaf9f2', 'voluntrack');
INSERT INTO "CertificateIssue" (id, "organizationId", "eventId", "accountId", series, mode, number,
  "operationId", "issuedAt", "issuedBy", "from", "to", snapshot, "templateVersion")
VALUES ('9cfb7aba-5bbf-418d-826b-62cc6be45737', 'voluntrack', '692d0e88-e903-476f-b131-c8162deaf9f2',
  '8b15d955-a7e7-4c94-a87a-0c7c6011cb59', 'LEGACY', 'OFFICIAL', 1, '4a8d5f60-370c-4c58-a9b5-cd07e5cc4d08',
  CURRENT_TIMESTAMP, '77ac0ec3-47a7-492b-ab5b-a7c3e7e297df', CURRENT_DATE, CURRENT_DATE,
  '{"officialFingerprint":"synthetic"}', 1);
SQL
  {
    printf '%s\n' 'SET ROLE voluntrack_migrator;'
    cat backend/prisma/migrations/20261130010000_gdpr_documents/migration.sql
    cat <<'SQL'
DO $$
BEGIN
  IF to_regclass('public."IdentityPhotoReview"') IS NOT NULL
    OR has_database_privilege('voluntrack_documents_worker', current_database(), 'CONNECT')
    OR has_schema_privilege('voluntrack_documents_worker', 'public', 'USAGE')
    OR NOT EXISTS (SELECT 1 FROM "VolunteerIdentityVerification"
      WHERE "accountId" = '8b15d955-a7e7-4c94-a87a-0c7c6011cb59' AND NOT physical AND "invalidatedAt" IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM "CertificateIssue" WHERE id = '9cfb7aba-5bbf-418d-826b-62cc6be45737'
      AND snapshot->>'officialFingerprint' = 'synthetic')
  THEN RAISE EXCEPTION 'The upgrade lost an official copy, preserved legacy photo access or accepted an unverified provenance.';
  END IF;
END $$;
SQL
  } | sql voluntrack_upgrade_test >/dev/null
  printf 'Upgrade invalidated legacy identity claims and removed the old worker access.\n'
}
