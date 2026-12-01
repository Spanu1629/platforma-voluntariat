#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
mode="${1:?Use --preview or --apply.}"
round="${2:?Supply the round identifier.}"
[[ "$mode" == --preview || "$mode" == --apply ]]
[[ "$round" =~ ^[a-z0-9][a-z0-9-]{0,31}$ ]]

install -d -m 0700 /run/voluntrack
exec 9>/run/voluntrack/staging-demo.lock
flock -n 9

prepare_trust
password="$(read_parameter staging/migrator)"
[[ "$password" =~ ^[a-f0-9]{48}$ ]]
host="$(database_host staging)"
export DATABASE_URL="postgresql://voluntrack_migrator:$password@$host:5432/voluntrack?sslmode=verify-full&sslrootcert=/run/trust/rds-ca.pem"
unset password
run() {
  docker exec -i -e DATABASE_URL voluntrack-staging-backend-1 node -e "$(cat scripts/staging-demo.cjs)" -- --execute "$mode" "$round"
}
if [[ "$mode" == --preview ]]; then
  run </dev/null
else
  image="$(mktemp)"
  trap 'rm -f -- "$image"' EXIT
  docker exec voluntrack-staging-edge-1 sh -c 'set -- /srv/assets/community-hero-*.webp; test "$#" -eq 1 && cat "$1"' >"$image"
  read_parameter "staging/demo-tests/$round" |
    python3 -c 'import base64,json,sys; print(json.dumps({"credentials":json.load(sys.stdin), "image":base64.b64encode(open(sys.argv[1],"rb").read()).decode()}))' "$image" |
    run
fi
