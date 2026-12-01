#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
container="voluntrack-edge-routing-$$"
cert="$(mktemp)"
cleanup() { docker rm -fv "$container" >/dev/null 2>&1 || true; rm -f -- "$cert"; }
trap cleanup EXIT
public_host=staging.example.test
image=caddy:2.11-alpine
docker run -d --name "$container" --publish 127.0.0.1::443 \
  -e "PUBLIC_HOST=$public_host" -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" "$image" >/dev/null
for _ in {1..30}; do
  if docker cp "$container:/data/caddy/pki/authorities/local/root.crt" "$cert" 2>/dev/null && [[ -s "$cert" ]]; then break; fi
  sleep 1
done
[[ -s "$cert" ]]
port="$(docker port "$container" 443/tcp)"
[[ "$port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
port="${port##*:}"
status() {
  curl --silent --show-error --noproxy '*' --max-time 8 --cacert "$cert" \
    --resolve "$public_host:$port:127.0.0.1" --output /dev/null --write-out '%{http_code}' \
    "https://$public_host:$port$1"
}
for endpoint in /api/openapi /api/openapi.json /api/openapi/specification /api/openapi/; do
  result="$(status "$endpoint")"
  if [[ "$result" != 404 ]]; then
    printf 'Expected the schema route %s to return 404, received %s.\n' "$endpoint" "$result" >&2
    exit 1
  fi
done
test "$(status /api/health/ready)" = 502
printf 'Caddy blocks schema routes over HTTPS before forwarding API requests.\n'
