#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."

round="${1:?Supply the round identifier.}"
mode="${2:---preview}"
[[ "$round" =~ ^[a-z0-9][a-z0-9-]{0,31}$ ]]
[[ "$mode" == --preview || "$mode" == --apply ]]
export VOLUNTRACK_AWS_CLI="${VOLUNTRACK_AWS_CLI:-aws}"
aws_cmd() { "$VOLUNTRACK_AWS_CLI" --region eu-north-1 --no-cli-pager "$@"; }
parameter="/voluntrack-demo/staging/demo-tests/$round"
host="$(aws_cmd cloudformation describe-stacks --stack-name voluntrack-demo \
  --query "Stacks[0].Outputs[?OutputKey=='HostInstance'].OutputValue | [0]" --output text)"
[[ "$host" =~ ^i-[a-f0-9]+$ ]]

if [[ "$mode" == --apply ]]; then
  python3 - "$round" "$parameter" <<'PY'
import json, os, secrets, subprocess, sys

round_id, name = sys.argv[1:]
cli = [os.environ['VOLUNTRACK_AWS_CLI'], '--region', 'eu-north-1', '--no-cli-pager', 'ssm']
prior = subprocess.run([*cli, 'get-parameter', '--name', name, '--query', 'Parameter.Type', '--output', 'text'],
                       capture_output=True, check=False)
if prior.returncode == 0:
    if prior.stdout.strip() != b'SecureString':
        sys.exit('Unexpected demonstration parameter type.')
    sys.exit(0)
if b'ParameterNotFound' not in prior.stderr:
    sys.exit('Could not verify the demonstration credential parameter.')
roles = ('organizer', 'coordinator', 'scanner', 'longShift', 'history', 'applicant', 'unverified', 'pending', 'occupied')
credentials = {role: {'email': f'demo-{round_id}-{role.lower()}@example.invalid',
                      'password': 'Aa1!' + secrets.token_urlsafe(27)} for role in roles}
with os.fdopen(os.memfd_create('staging-demo-parameter'), 'w+b') as payload:
    payload.write(json.dumps({'Name': name, 'Type': 'SecureString', 'Tier': 'Standard',
                              'Value': json.dumps(credentials, separators=(',', ':'))}).encode())
    payload.flush()
    payload.seek(0)
    result = subprocess.run([*cli, 'put-parameter', '--cli-input-json', f'file:///proc/self/fd/{payload.fileno()}'],
                            pass_fds=(payload.fileno(),), capture_output=True, check=False)
    if result.returncode:
        sys.exit('Could not create the encrypted demonstration credential parameter.')
PY
fi

parameters="$(python3 - "$mode" "$round" <<'PY'
import json, shlex, sys
command = ['bash', '/opt/voluntrack/deploy/scripts/staging-demo.sh', *sys.argv[1:]]
print(json.dumps({'commands': [shlex.join(command)], 'executionTimeout': ['120']}))
PY
)"
operation="$(aws_cmd ssm send-command --instance-ids "$host" --document-name AWS-RunShellScript \
  --parameters "$parameters" --query Command.CommandId --output text)"
if ! aws_cmd ssm wait command-executed --instance-id "$host" --command-id "$operation"; then
  printf 'Demonstration preparation did not complete successfully. Check the SSM command %s.\n' "$operation" >&2
  exit 1
fi
aws_cmd ssm get-command-invocation --instance-id "$host" --command-id "$operation" \
  --query StandardOutputContent --output text
if [[ "$mode" == --apply ]]; then printf 'Credențiale sintetice în SSM la %s\n' "$parameter"; fi
