#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
source_scope="${1:?Select primary or staging.}"
recovery_point="${2:?Supply the confirmed recovery point.}"
restore_host="${3:?Supply the isolated RDS hostname.}"
restored_db="${4:?Supply the new isolated database name.}"
case "$source_scope" in primary|staging) ;; *) exit 2 ;; esac
[[ "$recovery_point" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
[[ "$restored_db" =~ ^voluntrack_restore_[a-z0-9_]{1,28}$ ]]
[[ "$restore_host" =~ ^[a-z0-9.-]+\.eu-north-1\.rds\.amazonaws\.com$ ]]
primary_host="$(database_host primary)"
[[ "$restore_host" != "$primary_host" ]]
if staging_host="$(aws_cmd ssm get-parameter --name "/$stack/config/staging-host" \
  --query 'Parameter.Value' --output text 2>&1)"; then
  [[ "$staging_host" =~ ^[a-z0-9.-]+\.eu-north-1\.rds\.amazonaws\.com$ ]]
  [[ "$restore_host" != "$staging_host" ]]
elif [[ "$source_scope" != primary || "$staging_host" != *ParameterNotFound* ]]; then
  printf 'Could not verify the live staging endpoint.\n' >&2
  exit 1
fi

prepare_trust
export PGHOST="$restore_host" PGUSER=voluntrack_migrator PGDATABASE="$restored_db"
export PGSSLMODE=verify-full PGSSLROOTCERT=/run/trust/rds-ca.pem
PGPASSWORD="$(read_parameter "$source_scope/migrator")"
export PGPASSWORD
storage="$(read_parameter config/erasure-bucket)"
prefix="backups/$source_scope/$recovery_point"
confirmed="$(aws_cmd s3 cp "s3://$storage/$prefix.complete" - --only-show-errors)"
[[ "$confirmed" == "$recovery_point" ]]
pg_client() {
  docker run --rm -i --network host -v "$PWD/rds-ca.pem:/run/trust/rds-ca.pem:ro" \
    -e PGHOST -e PGUSER -e PGDATABASE -e PGPASSWORD -e PGSSLMODE -e PGSSLROOTCERT postgres:17-bookworm "$@"
}
populated="$(pg_client psql --no-psqlrc -qtAX --set ON_ERROR_STOP=1 -c \
  "SELECT COUNT(*) FROM pg_catalog.pg_class WHERE relnamespace = 'public'::regnamespace")"
[[ "$populated" == 0 ]]
aws_cmd s3 cp "s3://$storage/$prefix.dump" - --only-show-errors |
  pg_client pg_restore --exit-on-error --no-owner --no-acl --dbname="$PGDATABASE"

# Later journals are reapplied separately before the isolated target can receive traffic.
pg_client psql --no-psqlrc -q --set ON_ERROR_STOP=1 -c 'SELECT public.messaging_prepare_restore();' >/dev/null
printf 'Archive restored to an isolated database. Replay erasures and reconcile R2 before promotion.\n'
