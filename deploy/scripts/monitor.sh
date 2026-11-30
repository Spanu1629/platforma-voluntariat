#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
prepare_trust
topic="$(read_parameter config/alerts-topic)"
alert() { aws_cmd sns publish --topic-arn "$topic" --message "$1" --output text >/dev/null; }

if ! credits="$(aws_cmd freetier get-account-plan-state --region us-east-1 --output json)"; then
  alert 'VolunTrack cannot verify the AWS Free Plan balance.'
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
    alert 'VolunTrack AWS credits or remaining Free Plan time reached the preventive threshold.'
  fi
fi

export PGHOST PGPASSWORD PGUSER=voluntrack_bootstrap PGDATABASE=voluntrack_quota
export PGSSLMODE=verify-full PGSSLROOTCERT=/run/trust/rds-ca.pem
PGHOST="$(database_host primary)"
PGPASSWORD="$(read_parameter bootstrap/primary)"
if ! report="$(docker run --rm --network host -v "$PWD/rds-ca.pem:/run/trust/rds-ca.pem:ro" \
  -e PGHOST -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e PGSSLROOTCERT \
  postgres:17-bookworm psql -qAt -v ON_ERROR_STOP=1 -c "
    SELECT meter FROM provider_quota.status WHERE (reserved + external_reserve) * 5 >= ceiling * 4
    UNION ALL SELECT provider || '_check_due' FROM (VALUES ('r2'), ('resend')) AS required(provider)
    WHERE NOT EXISTS (SELECT 1 FROM provider_quota.checks WHERE checks.provider = required.provider
      AND verified_through > clock_timestamp() + interval '2 hours')
")"; then
  alert 'VolunTrack cannot verify the shared provider quota ledger.'
elif [[ -n "$report" ]]; then
  alert "VolunTrack quota check: $report"
fi

for scope in primary staging; do
  if ! systemctl is-enabled --quiet "voluntrack-backup@$scope.timer"; then continue; fi
  marker="/run/voluntrack/backup-$scope/last-confirmed"
  if [[ ! -s "$marker" ]] || [[ "$(find "$marker" -mmin +13 -print -quit)" ]]; then
    alert "VolunTrack $scope recovery point is approaching the RPO threshold."
  fi
done
