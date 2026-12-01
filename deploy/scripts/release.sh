#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
runtime="${1:?Select staging or primary.}"
case "$runtime" in
  staging)
    export PUBLIC_HOST=staging.voluntrack.dev PROVIDER_QUOTA_SCOPE=stage
    export MEDIA_S3_BUCKET=voluntrack-stage-editorial APP_SUBNET=172.29.114.0/28 APP_DYNAMIC_RANGE=172.29.114.8/29 EDGE_ADDRESS=172.29.114.2
    quota_role=voluntrack_quota_stage
    ;;
  primary)
    export PUBLIC_HOST=voluntrack.dev PROVIDER_QUOTA_SCOPE=presentation
    export MEDIA_S3_BUCKET=voluntrack-presentation-editorial APP_SUBNET=172.29.115.0/28 APP_DYNAMIC_RANGE=172.29.115.8/29 EDGE_ADDRESS=172.29.115.2
    quota_role=voluntrack_quota_presentation
    ;;
  *) exit 2 ;;
esac
install -d -m 0700 /run/voluntrack
exec 9>/run/voluntrack/release.lock
flock -n 9

export MIGRATION_IMAGE="${2:?}" BACKEND_IMAGE="${3:?}" FRONTEND_IMAGE="${4:?}" TUNNEL_IMAGE="${5:?}"
for image in "$MIGRATION_IMAGE" "$BACKEND_IMAGE" "$FRONTEND_IMAGE"; do
  [[ "$image" =~ ^[0-9]{12}\.dkr\.ecr\.eu-north-1\.amazonaws\.com/[a-z0-9/-]+@sha256:[a-f0-9]{64}$ ]] || exit 2
done
[[ "$TUNNEL_IMAGE" =~ ^cloudflare/cloudflared@sha256:[a-f0-9]{64}$ ]] || exit 2

prepare_trust
export DOCKER_CONFIG=/opt/voluntrack/docker-config AWS_ECR_DISABLE_CACHE=true
export IDENTITY_SECRET RESEND_API_KEY MEDIA_S3_ACCESS_KEY_ID MEDIA_S3_SECRET_ACCESS_KEY TUNNEL_TOKEN
export MEDIA_S3_ENDPOINT DATABASE_URL MIGRATION_DATABASE_URL PROVIDER_QUOTA_DATABASE_URL
tls='sslmode=verify-full&sslrootcert=/run/trust/rds-ca.pem'
password() {
  local value
  value="$(read_parameter "$1")"
  [[ "$value" =~ ^[a-f0-9]{48}$ ]] || return 1
  printf '%s' "$value"
}
app_host="$(database_host "$runtime")"
quota_host="$(database_host primary)"
DATABASE_URL="postgresql://voluntrack_app:$(password "$runtime/database")@$app_host:5432/voluntrack?$tls"
MIGRATION_DATABASE_URL="postgresql://voluntrack_migrator:$(password "$runtime/migrator")@$app_host:5432/voluntrack?$tls"
PROVIDER_QUOTA_DATABASE_URL="postgresql://$quota_role:$(password "$runtime/quota")@$quota_host:5432/voluntrack_quota?$tls"
IDENTITY_SECRET="$(read_parameter "$runtime/identity")"
RESEND_API_KEY="$(read_parameter "$runtime/resend")"
MEDIA_S3_ACCESS_KEY_ID="$(read_parameter "$runtime/r2-access-key")"
MEDIA_S3_SECRET_ACCESS_KEY="$(read_parameter "$runtime/r2-secret")"
MEDIA_S3_ENDPOINT="$(read_parameter config/r2-endpoint)"
TUNNEL_TOKEN=''
if [[ "${VOLUNTRACK_CONNECT_TUNNEL:-0}" == 1 ]]; then
  TUNNEL_TOKEN="$(read_parameter "$runtime/tunnel")"
  [[ -n "$TUNNEL_TOKEN" ]] || exit 2
fi
[[ "$MEDIA_S3_ENDPOINT" =~ ^https://[a-f0-9]{32}\.eu\.r2\.cloudflarestorage\.com$ ]] || exit 2
[[ "$IDENTITY_SECRET" =~ ^[a-f0-9]{64}$ ]] || exit 2

compose() { docker compose --project-name "voluntrack-$runtime" -f compose.yaml "$@"; }
compose config --quiet
compose --profile maintenance pull --quiet migrate backend edge
compose --profile maintenance run --rm --no-deps migrate
compose up -d --wait --wait-timeout 120 backend edge
if [[ "${VOLUNTRACK_CONNECT_TUNNEL:-0}" == 1 ]]; then
  compose pull --quiet tunnel
  if ! compose up -d --no-deps --wait --wait-timeout 60 tunnel; then
    compose stop tunnel
    printf '%s\n' 'Cloudflare connector did not establish a connection. Check the managed tunnel settings.' >&2
    exit 1
  fi
fi
printf 'Release services ready for %s.\n' "$runtime"
