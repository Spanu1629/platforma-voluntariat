#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/host-settings.sh
scope="${1:?Select primary or staging.}"
image="${2:?Supply the migrator image digest.}"
case "$scope" in primary|staging) ;; *) exit 2 ;; esac
[[ "$image" =~ ^[0-9]{12}\.dkr\.ecr\.eu-north-1\.amazonaws\.com/[a-z0-9/-]+@sha256:[a-f0-9]{64}$ ]]

prepare_trust
export DOCKER_CONFIG=/opt/voluntrack/docker-config AWS_ECR_DISABLE_CACHE=true
migrator="$(read_parameter "$scope/migrator")"
[[ "$migrator" =~ ^[a-f0-9]{48}$ ]]
host="$(database_host "$scope")"
export DATABASE_URL="postgresql://voluntrack_migrator:$migrator@$host:5432/voluntrack?sslmode=verify-full&sslrootcert=/run/trust/rds-ca.pem"
docker pull --quiet "$image"
docker run --rm --network host -e DATABASE_URL \
  -v "$PWD/rds-ca.pem:/run/trust/rds-ca.pem:ro" "$image" npm run db:migrate
