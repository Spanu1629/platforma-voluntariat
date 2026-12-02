#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
automatic=false
if [[ "${1:-}" == --automatic ]]; then automatic=true; shift; fi
provider="${1:?Select r2 or resend.}"
case "$provider" in
  r2) measures=(r2_storage r2_write r2_read); lock=1 ;;
  resend) measures=(resend_daily resend_monthly); lock=2 ;;
  *) exit 2 ;;
esac
shift
count="${#measures[@]}"
if $automatic; then
  [[ $# == $((count * 2)) ]] || exit 2
else
  [[ $# == "$count" ]] || exit 2
fi
values=("${@:1:count}")
shift "$count"
expected=("$@")
for usage in "${values[@]}"; do [[ "$usage" =~ ^[0-9]{1,14}$ ]] || exit 2; done
for usage in "${expected[@]}"; do [[ "$usage" == - || "$usage" =~ ^[0-9]{1,14}$ ]] || exit 2; done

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
    meter="${measures[$index]}"
    value="${values[$index]}"
    if $automatic; then
      prior="${expected[$index]}"
      [[ "$prior" != - ]] || prior=NULL
      printf 'DO $guard$ BEGIN '
      printf "IF NOT EXISTS (SELECT 1 FROM provider_quota.limits WHERE meter = '%s' AND (external_reserve <= %s OR external_reserve = %s)) THEN " "$meter" "$value" "$prior"
      printf "RAISE EXCEPTION 'Automatic quota observation conflicts with the current reserve'; END IF; END; \$guard\$;\n"
    fi
    printf "UPDATE provider_quota.limits SET external_reserve = %s WHERE meter = '%s';\n" "$value" "$meter"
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
