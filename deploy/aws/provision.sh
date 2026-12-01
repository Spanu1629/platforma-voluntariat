#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
stack=voluntrack-demo
aws_cli="${VOLUNTRACK_AWS_CLI:-aws}"
aws_cmd() { "$aws_cli" --region eu-north-1 "$@"; }

plan="$(aws_cmd freetier get-account-plan-state --region us-east-1 --output json)"
printf '%s' "$plan" | python3 -c '
import datetime, json, sys
plan = json.load(sys.stdin)
remaining = plan.get("accountPlanRemainingCredits", {})
expiry = datetime.datetime.fromisoformat(plan["accountPlanExpirationDate"].replace("Z", "+00:00"))
safe_until = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=35)
if plan["accountPlanType"] != "FREE" or plan["accountPlanStatus"] != "ACTIVE" or expiry < safe_until:
    sys.exit("Active AWS Free Plan covering the evaluation window is required.")
if remaining.get("unit") != "USD" or remaining.get("amount", 0) < 60:
    sys.exit("Insufficient confirmed AWS credits for infrastructure and recovery tests.")
print("AWS Free Plan and credit reserve confirmed.")
'

aws_cmd cloudformation validate-template --template-body file://deploy/aws/infrastructure.yml --no-cli-pager >/dev/null
stack_status="$(aws_cmd cloudformation list-stacks --stack-status-filter ROLLBACK_COMPLETE \
  --query "StackSummaries[?StackName=='$stack'].StackStatus | [0]" --output text)"
if [[ "$stack_status" == ROLLBACK_COMPLETE ]]; then
  project="$(aws_cmd cloudformation describe-stacks --stack-name "$stack" \
    --query "Stacks[0].Tags[?Key=='Project'].Value | [0]" --output text)"
  active="$(aws_cmd cloudformation list-stack-resources --stack-name "$stack" \
    --query 'length(StackResourceSummaries[?ResourceStatus!=`DELETE_COMPLETE`])' --output text)"
  [[ "$project" == VolunTrack && "$active" == 0 ]] || {
    printf 'Rolled-back stack could not be verified as empty and dedicated to VolunTrack.\n' >&2
    exit 1
  }
  aws_cmd cloudformation delete-stack --stack-name "$stack"
  aws_cmd cloudformation wait stack-delete-complete --stack-name "$stack"
fi

for environment in primary staging; do
  parameter="/$stack/bootstrap/$environment"
  if error="$(aws_cmd ssm get-parameter --name "$parameter" --query 'Parameter.Type' --output text 2>&1)"; then
    if [[ "$error" != SecureString ]]; then printf 'Unexpected existing parameter type.\n' >&2; exit 1; fi
  elif [[ "$error" == *ParameterNotFound* ]]; then
    python3 - "$aws_cli" "$parameter" <<'PY'
import json, os, secrets, subprocess, sys
with os.fdopen(os.memfd_create("secure-parameter"), "w+b") as payload:
    payload.write(json.dumps({"Name": sys.argv[2], "Type": "SecureString", "Tier": "Standard",
                              "Value": secrets.token_hex(24)}).encode())
    payload.flush()
    payload.seek(0)
    result = subprocess.run([sys.argv[1], "--region", "eu-north-1", "ssm", "put-parameter",
                             "--cli-input-json", f"file:///proc/self/fd/{payload.fileno()}", "--no-cli-pager"],
                            pass_fds=(payload.fileno(),), capture_output=True)
    if result.returncode:
        sys.exit("Could not create an encrypted Standard Parameter Store value.")
PY
  else
    printf 'Could not verify the bootstrap parameter.\n' >&2
    exit 1
  fi
done

aws_cmd cloudformation deploy --stack-name "$stack" --template-file deploy/aws/infrastructure.yml \
  --capabilities CAPABILITY_IAM --parameter-overrides WithStaging=yes \
  --no-fail-on-empty-changeset --tags Project=VolunTrack Environment=synthetic
