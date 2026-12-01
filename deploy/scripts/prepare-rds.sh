#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
prepare_trust

export PGUSER=voluntrack_bootstrap PGSSLMODE=verify-full PGSSLROOTCERT=/run/trust/rds-ca.pem
export PGCONNECT_TIMEOUT=8 PGHOST PGPASSWORD PGDATABASE
export VT_MIGRATOR_PASSWORD VT_APP_PASSWORD VT_BACKUP_PASSWORD VT_QUOTA_STAGE_PASSWORD VT_QUOTA_PRESENTATION_PASSWORD
export VT_PREPARE_STAGE=false
if [[ "$*" == "primary staging" ]]; then
  VT_PREPARE_STAGE=true
elif [[ "$*" != primary ]]; then
  printf 'Supply primary or primary staging.\n' >&2
  exit 1
fi

psql() {
  docker run --rm -i --network host \
    -v "$PWD/rds-ca.pem:/run/trust/rds-ca.pem:ro" \
    -e PGHOST -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e PGSSLROOTCERT -e PGCONNECT_TIMEOUT \
    -e VT_MIGRATOR_PASSWORD -e VT_APP_PASSWORD -e VT_BACKUP_PASSWORD \
    -e VT_PREPARE_STAGE -e VT_QUOTA_STAGE_PASSWORD -e VT_QUOTA_PRESENTATION_PASSWORD \
    postgres:17-bookworm psql -q --no-psqlrc --set ON_ERROR_STOP=1 "$@"
}

for scope in "$@"; do
  PGHOST="$(database_host "$scope")"
  PGDATABASE=postgres
  PGPASSWORD="$(read_parameter "bootstrap/$scope")"
  VT_MIGRATOR_PASSWORD="$(read_parameter "$scope/migrator")"
  VT_APP_PASSWORD="$(read_parameter "$scope/database")"
  VT_BACKUP_PASSWORD="$(read_parameter "$scope/backup")"
  psql <<'SQL'
\getenv migrator VT_MIGRATOR_PASSWORD
\getenv app VT_APP_PASSWORD
\getenv backup VT_BACKUP_PASSWORD
SELECT 'CREATE ROLE voluntrack_migrator LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'voluntrack_migrator') \gexec
SELECT 'CREATE ROLE voluntrack_app LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'voluntrack_app') \gexec
SELECT 'CREATE ROLE voluntrack_backup LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'voluntrack_backup') \gexec
ALTER ROLE voluntrack_migrator PASSWORD :'migrator';
ALTER ROLE voluntrack_app PASSWORD :'app';
ALTER ROLE voluntrack_backup PASSWORD :'backup';
GRANT voluntrack_migrator TO voluntrack_bootstrap;
SELECT 'CREATE DATABASE voluntrack OWNER voluntrack_migrator' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'voluntrack') \gexec
REVOKE ALL ON DATABASE voluntrack FROM PUBLIC;
GRANT CONNECT ON DATABASE voluntrack TO voluntrack_app, voluntrack_backup;
SQL
  PGDATABASE=voluntrack psql <<'SQL'
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO voluntrack_app, voluntrack_backup;
SET ROLE voluntrack_migrator;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO voluntrack_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO voluntrack_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO voluntrack_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO voluntrack_backup;
SQL
done

PGHOST="$(database_host primary)"
PGPASSWORD="$(read_parameter bootstrap/primary)"
PGDATABASE=postgres
if [[ "$VT_PREPARE_STAGE" == true ]]; then
  VT_QUOTA_STAGE_PASSWORD="$(read_parameter staging/quota)"
fi
VT_QUOTA_PRESENTATION_PASSWORD="$(read_parameter primary/quota)"
psql <<'SQL'
\getenv stage_enabled VT_PREPARE_STAGE
\getenv presentation VT_QUOTA_PRESENTATION_PASSWORD
SELECT 'CREATE ROLE voluntrack_quota_presentation LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'voluntrack_quota_presentation') \gexec
ALTER ROLE voluntrack_quota_presentation PASSWORD :'presentation';
SELECT 'CREATE DATABASE voluntrack_quota' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'voluntrack_quota') \gexec
REVOKE ALL ON DATABASE voluntrack_quota FROM PUBLIC;
GRANT CONNECT ON DATABASE voluntrack_quota TO voluntrack_quota_presentation;
\if :stage_enabled
  \getenv stage VT_QUOTA_STAGE_PASSWORD
  SELECT 'CREATE ROLE voluntrack_quota_stage LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'voluntrack_quota_stage') \gexec
  ALTER ROLE voluntrack_quota_stage PASSWORD :'stage';
  GRANT CONNECT ON DATABASE voluntrack_quota TO voluntrack_quota_stage;
\endif
SQL
PGDATABASE=voluntrack_quota
psql < sql/provider-quota.sql
psql <<'SQL'
REVOKE ALL ON SCHEMA public FROM PUBLIC;
\getenv stage_enabled VT_PREPARE_STAGE
GRANT USAGE ON SCHEMA provider_quota TO voluntrack_quota_presentation;
GRANT EXECUTE ON FUNCTION provider_quota.reserve(text, text, uuid, integer)
  TO voluntrack_quota_presentation;
INSERT INTO provider_quota.namespaces VALUES
  ('voluntrack_quota_presentation', 'presentation')
ON CONFLICT DO NOTHING;
\if :stage_enabled
  GRANT USAGE ON SCHEMA provider_quota TO voluntrack_quota_stage;
  GRANT EXECUTE ON FUNCTION provider_quota.reserve(text, text, uuid, integer)
    TO voluntrack_quota_stage;
  INSERT INTO provider_quota.namespaces VALUES ('voluntrack_quota_stage', 'stage')
  ON CONFLICT DO NOTHING;
\endif
SQL
printf 'Prepared the application databases and shared quota ledger.\n'
