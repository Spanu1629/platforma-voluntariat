#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
scope="${1:?Select primary or staging.}"
case "$scope" in primary|staging) ;; *) exit 2 ;; esac

prepare_trust
storage="$(read_parameter config/erasure-bucket)"
alerts="$(read_parameter config/alerts-topic)"
trap 'aws_cmd sns publish --topic-arn "$alerts" \
  --message "VolunTrack $scope backup failed. Check the last confirmed recovery point." >/dev/null || true' ERR

export PGHOST PGPASSWORD PGUSER=voluntrack_backup PGDATABASE=voluntrack
export PGSSLMODE=verify-full PGSSLROOTCERT=/run/trust/rds-ca.pem
PGHOST="$(database_host "$scope")"
PGPASSWORD="$(read_parameter "$scope/backup")"
scope_dir="/run/voluntrack/backup-$scope"
install -d -m 0700 "$scope_dir"
exec 9>"$scope_dir/lock"
flock -n 9

client() {
  docker run --rm --network host --cpus .3 --memory 128m \
    -v "$PWD/rds-ca.pem:/run/trust/rds-ca.pem:ro" \
    -e PGHOST -e PGPASSWORD -e PGUSER -e PGDATABASE -e PGSSLMODE -e PGSSLROOTCERT \
    postgres:17-bookworm "$@"
}
upload() { aws_cmd s3 cp - "$1" --sse AES256 --only-show-errors; }

recovery_point="$(client psql -qAt -v ON_ERROR_STOP=1 -c \
  "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYYMMDD\"T\"HH24MISS\"Z\"')")"
[[ "$recovery_point" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
archive="s3://$storage/backups/$scope/$recovery_point"
journal="s3://$storage/erasure/$scope/$recovery_point.csv"

# Streams never write PostgreSQL rows or dumps to the host filesystem.
client pg_dump --format=custom --compress=1 --no-owner --no-acl --lock-wait-timeout=8s |
  upload "$archive.dump"
client psql -qAt -v ON_ERROR_STOP=1 -c 'COPY (
  SELECT scope, "subjectId", "eventId", "erasedAt" FROM public."PrivacyErasure"
  WHERE "erasedAt" >= clock_timestamp() - interval '\''8 days'\''
  ORDER BY "erasedAt", id
) TO STDOUT WITH (FORMAT CSV)' | upload "$journal"

printf '%s\n' "$recovery_point" | upload "$archive.complete"
printf '%s\n' "$recovery_point" > "$scope_dir/last-confirmed"
printf 'PostgreSQL recovery point completed for %s.\n' "$scope"
