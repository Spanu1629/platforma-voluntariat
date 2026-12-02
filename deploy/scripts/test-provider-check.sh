#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
temp="$(mktemp -d)"
export VOLUNTRACK_TEST_QUOTA_DB="voluntrack-collector-test-$$"
cleanup() {
  docker stop "$VOLUNTRACK_TEST_QUOTA_DB" >/dev/null 2>&1 || :
  rm -f -- "$temp/scripts/host-settings.sh" "$temp/scripts/provider-check.sh"
  rmdir -- "$temp/scripts" "$temp"
}
trap cleanup EXIT

mkdir "$temp/scripts"
cp scripts/provider-check.sh "$temp/scripts/"
cat > "$temp/scripts/host-settings.sh" <<'STUB'
prepare_trust() { :; }
database_host() { printf 'fixture'; }
read_parameter() { printf 'fixture'; }
docker() {
  command docker exec -i "$VOLUNTRACK_TEST_QUOTA_DB" psql -q --no-psqlrc -v ON_ERROR_STOP=1 -U postgres
}
STUB

docker run --detach --rm --network none --name "$VOLUNTRACK_TEST_QUOTA_DB" \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-bookworm >/dev/null
for attempt in {1..25}; do
  if docker exec "$VOLUNTRACK_TEST_QUOTA_DB" pg_isready -q -h 127.0.0.1 -U postgres; then break; fi
  sleep 1
done
psql() { docker exec -i "$VOLUNTRACK_TEST_QUOTA_DB" psql -qAt -v ON_ERROR_STOP=1 -U postgres "$@"; }
psql < sql/provider-quota.sql

writer="$temp/scripts/provider-check.sh"
state() {
  psql -c "SELECT
    (SELECT external_reserve FROM provider_quota.limits WHERE meter = 'resend_daily'),
    (SELECT external_reserve FROM provider_quota.limits WHERE meter = 'resend_monthly'),
    verified_through > statement_timestamp() + interval '23 hours'
    FROM provider_quota.checks WHERE provider = 'resend'"
}

bash "$writer" resend 40 400 >/dev/null
psql -c "UPDATE provider_quota.checks SET verified_through = '2000-01-01' WHERE provider = 'resend'"
if bash "$writer" --automatic resend 42 390 - - >/dev/null 2>&1; then
  printf '%s\n' 'Unsafe automatic decrease was accepted.' >&2
  exit 1
fi
[[ "$(state)" == '40|400|f' ]]
bash "$writer" --automatic resend 42 390 - 400 >/dev/null
[[ "$(state)" == '42|390|t' ]]
bash "$writer" resend 0 0 >/dev/null
[[ "$(state)" == '0|0|t' ]]
printf '%s\n' 'Quota writer rejects partial updates and keeps the existing manual flow.'
