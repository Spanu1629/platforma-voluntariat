#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
stack=voluntrack-demo
aws_cli="${VOLUNTRACK_AWS_CLI:-aws}"
aws_cmd() { "$aws_cli" --region eu-north-1 --no-cli-pager "$@"; }
output() {
  aws_cmd cloudformation describe-stacks --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}

[[ "$(aws_cmd cloudformation describe-stacks --stack-name "$stack" --query 'Stacks[0].StackStatus' --output text)" =~ ^(CREATE|UPDATE)_COMPLETE$ ]]
revision="$(git rev-parse --verify "${1:?Supply the checked release commit.}^{commit}")"
[[ "$revision" =~ ^[a-f0-9]{40}$ ]]

host="$(output HostInstance)"
bucket="$(output ErasureStorage)"
[[ "$host" =~ ^i-[a-f0-9]+$ && "$bucket" =~ ^[a-z0-9-]+$ ]]
scopes=(primary)
entries=(primary-host:PrimaryHostname erasure-bucket:ErasureStorage alerts-topic:AlertsTopic)
staging_host="$(output StagingHostname)"
if [[ -n "$staging_host" && "$staging_host" != None ]]; then
  scopes+=(staging)
  entries+=(staging-host:StagingHostname)
fi
for entry in "${entries[@]}"; do
  parameter="${entry%%:*}"
  value="$(output "${entry#*:}")"
  [[ -n "$value" && "$value" != None ]]
  aws_cmd ssm put-parameter --name "/$stack/config/$parameter" --type String --tier Standard \
    --value "$value" --overwrite >/dev/null
done

python3 - "$aws_cli" "$stack" "${scopes[@]}" <<'PY'
import json, os, secrets, subprocess, sys
cli, stack, *scopes = sys.argv[1:]
base = [cli, "--region", "eu-north-1", "--no-cli-pager", "ssm"]
for scope in scopes:
    for key in ("database", "migrator", "quota", "backup", "identity"):
        name = f"/{stack}/{scope}/{key}"
        prior = subprocess.run([*base, "get-parameter", "--name", name, "--query", "Parameter.Type", "--output", "text"], capture_output=True)
        if prior.returncode == 0:
            if prior.stdout.strip() != b"SecureString":
                sys.exit("Unexpected existing runtime parameter type.")
            continue
        if b"ParameterNotFound" not in prior.stderr:
            sys.exit("Could not verify the runtime parameter.")
        with os.fdopen(os.memfd_create("secure-parameter"), "w+b") as payload:
            payload.write(json.dumps({"Name": name, "Type": "SecureString", "Tier": "Standard",
                                      "Value": secrets.token_hex(32 if key == "identity" else 24)}).encode())
            payload.flush()
            payload.seek(0)
            result = subprocess.run([*base, "put-parameter", "--cli-input-json", f"file:///proc/self/fd/{payload.fileno()}"],
                                    pass_fds=(payload.fileno(),), capture_output=True)
            if result.returncode:
                sys.exit("Could not create an encrypted Standard Parameter Store value.")
PY

archive="$(mktemp)"
trap 'rm -f -- "$archive"' EXIT
git archive --format=tar.gz "$revision" deploy > "$archive"
digest="$(sha256sum "$archive" | cut -d' ' -f1)"
uri="s3://$bucket/release/$revision.tar.gz"
aws_cmd s3 cp "$archive" "$uri" --sse AES256 --only-show-errors
commands="$(python3 - "$uri" "$digest" "${scopes[@]}" <<'PY'
import json, shlex, sys
uri, digest, *scopes = map(shlex.quote, sys.argv[1:])
commands = [
    "set -eu",
    "umask 077",
    "archive=$(mktemp)",
    "trap 'rm -f -- \"$archive\"' EXIT",
    f"aws --region eu-north-1 s3 cp {uri} \"$archive\" --only-show-errors",
    f"printf '%s  %s\\n' {digest} \"$archive\" | sha256sum --strict -c -",
    "install -d -m 0750 /opt/voluntrack",
    "tar --no-same-owner -xzf \"$archive\" -C /opt/voluntrack",
    "bash /opt/voluntrack/deploy/scripts/install-tools.sh",
    "bash /opt/voluntrack/deploy/scripts/prepare-rds.sh " + " ".join(scopes),
]
print(json.dumps({"commands": commands, "executionTimeout": ["360"]}))
PY
)"
operation="$(aws_cmd ssm send-command --instance-ids "$host" --document-name AWS-RunShellScript \
  --parameters "$commands" --query 'Command.CommandId' --output text)"
aws_cmd ssm wait command-executed --instance-id "$host" --command-id "$operation"
aws_cmd ssm get-command-invocation --instance-id "$host" --command-id "$operation" \
  --query 'Status' --output text
