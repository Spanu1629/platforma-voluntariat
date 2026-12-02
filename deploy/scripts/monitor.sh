#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
umask 077
state_dir="${STATE_DIRECTORY:-/var/lib/voluntrack-monitor}"
publish_failed=0
topic="$(read_parameter config/alerts-topic)"
alert() {
  if aws_cmd sns publish --topic-arn "$topic" --message "$1" --output text >/dev/null; then
    return 0
  fi
  publish_failed=1
  return 1
}
write_state() {
  local file="$1" value="$2" temp
  temp="$(mktemp "$state_dir/.state.XXXXXXXX")" || return 1
  if printf '%s\n' "$value" > "$temp" && mv -f -- "$temp" "$state_dir/$file"; then
    return 0
  fi
  rm -f -- "$temp"
  return 1
}

if ! credits="$(aws_cmd freetier get-account-plan-state --region us-east-1 --output json)"; then
  alert 'VolunTrack cannot verify the AWS Free Plan balance.' || :
else
  if ! printf '%s' "$credits" | python3 -c '
import datetime, json, sys
data = json.load(sys.stdin)
remaining = data.get("accountPlanRemainingCredits", {})
expiry = datetime.datetime.fromisoformat(data["accountPlanExpirationDate"].replace("Z", "+00:00"))
soon = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=7)
sys.exit(data["accountPlanType"] != "FREE" or data["accountPlanStatus"] != "ACTIVE" or
         expiry < soon or remaining.get("unit") != "USD" or remaining.get("amount", 0) < 30)
'; then
    alert 'VolunTrack AWS credits or remaining Free Plan time reached the preventive threshold.' || :
  fi
fi

export PGHOST PGPASSWORD PGUSER=voluntrack_bootstrap PGDATABASE=voluntrack_quota
export PGSSLMODE=verify-full PGSSLROOTCERT=/run/trust/rds-ca.pem
if ! prepare_trust ||
   ! PGHOST="$(database_host primary)" ||
   ! PGPASSWORD="$(read_parameter bootstrap/primary)" ||
   ! report="$(docker run --rm --network host -v "$PWD/rds-ca.pem:/run/trust/rds-ca.pem:ro" \
  -e PGHOST -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e PGSSLROOTCERT \
  postgres:17-bookworm psql -qAt -v ON_ERROR_STOP=1 -c "
    SELECT 'threshold', meter, '' FROM provider_quota.status WHERE (reserved + external_reserve) * 5 >= ceiling * 4
    UNION ALL
    SELECT CASE
      WHEN verified_through IS NULL OR verified_through <= statement_timestamp() THEN 'critical'
      WHEN verified_through <= statement_timestamp() + interval '2 hours' THEN 'info'
      ELSE 'healthy'
    END, required.provider, COALESCE(extract(epoch FROM verified_through)::bigint::text, 'missing')
    FROM (VALUES ('r2'), ('resend')) AS required(provider)
    LEFT JOIN provider_quota.checks USING (provider)
")"; then
  alert 'VolunTrack cannot verify the shared provider quota ledger.' || :
else
  thresholds=() reminders=()
  while IFS='|' read -r severity name episode; do
    case "$severity" in
      threshold) thresholds+=("$name") ;;
      critical)
        [[ "$name" == r2 || "$name" == resend ]] || continue
        prior=''
        [[ ! -r "$state_dir/$name-critical" ]] || read -r prior < "$state_dir/$name-critical" || :
        if [[ "$prior" != "$episode" ]] && alert "VolunTrack critical quota check: $name verification missing or expired."; then
          write_state "$name-critical" "$episode" || publish_failed=1
        fi
        ;;
      info|healthy)
        [[ "$name" == r2 || "$name" == resend ]] || continue
        if [[ -e "$state_dir/$name-critical" ]]; then
          rm -f -- "$state_dir/$name-critical" || publish_failed=1
        fi
        if [[ "$severity" == info ]]; then reminders+=("$name"); fi
        ;;
    esac
  done <<< "$report"

  if (( ${#thresholds[@]} )); then
    alert "VolunTrack quota check: ${thresholds[*]}" || :
  fi
  if (( ${#reminders[@]} )); then
    if [[ -d "$state_dir" && -w "$state_dir" ]]; then
      if ! (
        flock -w 2 9 || exit 1
        last=0
        [[ ! -r "$state_dir/last-reminder" ]] || read -r last < "$state_dir/last-reminder" || :
        now="$(date +%s)"
        if [[ ! "$last" =~ ^[0-9]{1,12}$ ]]; then
          printf '%s\n' 'VolunTrack informational alert state is invalid.' >&2
          exit 1
        fi
        if (( now >= 10#$last + 86400 )); then
          alert "VolunTrack quota reminder: verification due for ${reminders[*]}." &&
            write_state last-reminder "$now"
        fi
      ) 9> "$state_dir/reminder.lock"; then
        publish_failed=1
      fi
    else
      printf '%s\n' 'VolunTrack informational alert state directory is unavailable.' >&2
      publish_failed=1
    fi
  fi
fi

for scope in primary staging; do
  if ! systemctl is-enabled --quiet "voluntrack-backup@$scope.timer"; then continue; fi
  marker="/run/voluntrack/backup-$scope/last-confirmed"
  if [[ ! -s "$marker" ]] || [[ "$(find "$marker" -mmin +13 -print -quit)" ]]; then
    alert "VolunTrack $scope recovery point is approaching the RPO threshold." || :
  fi
done

exit "$publish_failed"
