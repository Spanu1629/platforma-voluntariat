#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
project="voluntrack-frontend-test-$$"
runtime="$(mktemp)"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export MIGRATOR_PASSWORD="$(openssl rand -hex 32)"
export APP_PASSWORD="$(openssl rand -hex 32)"
export VOLUNTRACK_PORT=0
export IDENTITY_PUBLIC_URL=https://localhost:3443
export IDENTITY_SECRET="$(openssl rand -hex 32)"
export IDENTITY_MAIL_TRANSPORT=disabled
export IDENTITY_MAIL_FROM=
export IDENTITY_TRUSTED_PROXIES=
export RESEND_API_KEY=
export DOCUMENTS_DEMO=false
export PRIVACY_PILOT_EVALUATED_ON=
export MEDIA_S3_ENDPOINT=http://media-store:9090
export MEDIA_S3_BUCKET=voluntrack-editorial-test
export MEDIA_S3_REGION=us-east-1
export MEDIA_S3_ACCESS_KEY_ID=local-s3mock
export MEDIA_S3_SECRET_ACCESS_KEY=local-s3mock
export FRONTEND_TEST_PASSWORD="$(openssl rand -hex 16)"
export FRONTEND_REAL_API=1

cat > "$runtime" <<'YAML'
services:
  backend:
    environment:
      NODE_ENV: test
YAML

compose() {
  docker compose -p "$project" -f compose.yaml -f "$runtime" "$@"
}
cleanup() {
  compose down --volumes --timeout 5
  unlink "$runtime"
}
trap cleanup EXIT

compose config --quiet
compose up -d --build --wait --wait-timeout 120
compose run --rm -T --no-deps --env NODE_ENV=test --env FRONTEND_TEST_PASSWORD migrate node < frontend/test/seed.cjs
export VOLUNTRACK_API_ORIGIN="http://$(compose port backend 3000)"
npm --prefix frontend run test:e2e -- "$@"
