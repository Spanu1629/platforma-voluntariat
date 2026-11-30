#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
provider="${1:?Select r2 or resend.}"
case "$provider" in
  r2) [[ $# == 4 ]] || exit 2; measures=(r2_storage r2_write r2_read); lock=1 ;;
  resend) [[ $# == 3 ]] || exit 2; measures=(resend_daily resend_monthly); lock=2 ;;
  *) exit 2 ;;
esac
shift
for usage in "$@"; do [[ "$usage" =~ ^[0-9]{1,14}$ ]] || exit 2; done

prepare_trust
export PGHOST PGPASSWORD PGUSER=voluntrack_bootstrap PGDATABASE=voluntrack_quota
export PGSSLMODE=verify-full PGSSLROOTCERT=/run/trust/rds-ca.pem
PGHOST="$(database_host primary)"
PGPASSWORD="$(read_parameter bootstrap/primary)"

# Treat observed provider use as an additional reserve. This errs on the side
# of reserving too much when the delayed dashboard totals include local calls.
{
  printf 'BEGIN;\nSELECT pg_advisory_xact_lock(19820924, %d);\n' "$lock"
  for index in "${!measures[@]}"; do
    printf "UPDATE provider_quota.limits SET external_reserve = %s WHERE meter = '%s';\n" \
      "$1" "${measures[$index]}"
    shift
  done
  printf "INSERT INTO provider_quota.checks VALUES ('%s', clock_timestamp() + interval '24 hours') " "$provider"
  printf 'ON CONFLICT (provider) DO UPDATE SET verified_through = excluded.verified_through;\n'
  printf "DELETE FROM provider_quota.request_rate WHERE bucket < clock_timestamp() - interval '1 day';\n"
  printf "DELETE FROM provider_quota.usage WHERE bucket < clock_timestamp() - interval '34 days';\n"
  printf 'COMMIT;\n'
} | docker run --rm -i --network host -v "$PWD/rds-ca.pem:/run/trust/rds-ca.pem:ro" \
  -e PGHOST -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e PGSSLROOTCERT \
  postgres:17-bookworm psql -q --no-psqlrc --set ON_ERROR_STOP=1 >/dev/null
printf 'Recorded the provider usage check for %s.\n' "$provider"
