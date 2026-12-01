#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
project="voluntrack-test-$$"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export MIGRATOR_PASSWORD="$(openssl rand -hex 32)"
export APP_PASSWORD="$(openssl rand -hex 32)"
export VOLUNTRACK_PORT=0
# Keep the container used for readiness disconnected from any real mail transport.
export IDENTITY_MAIL_TRANSPORT=disabled
export IDENTITY_PUBLIC_URL=
export IDENTITY_SECRET=
export IDENTITY_MAIL_FROM=
export RESEND_API_KEY=
export DOCUMENTS_DEMO=false
export PRIVACY_PILOT_EVALUATED_ON=
export IDENTITY_TRUSTED_PROXIES=
# The integration suite uses only the fresh S3Mock in the test project.
export MEDIA_S3_ENDPOINT=http://media-store:9090
export MEDIA_S3_BUCKET=voluntrack-editorial-test
export MEDIA_S3_REGION=us-east-1
export MEDIA_S3_ACCESS_KEY_ID=local-s3mock
export MEDIA_S3_SECRET_ACCESS_KEY=local-s3mock
export TEST_APP_URL="postgresql://voluntrack_app:${APP_PASSWORD}@db:5432/voluntrack"
export TEST_BACKEND_URL="http://backend:3000"

compose() {
  docker compose -p "$project" -f compose.yaml -f "$test_runtime" "$@"
}

override="$(mktemp)"
test_runtime="$(mktemp)"
cat >"$test_runtime" <<'YAML'
services:
  migrate:
    build:
      target: integration-test
  backend:
    environment:
      NODE_ENV: test
YAML
cleanup() {
  compose down --volumes --timeout 5
  unlink "$override"
  unlink "$test_runtime"
}
trap cleanup EXIT

compose config --quiet
compose up -d --build --wait --wait-timeout 90
compose run --rm --no-deps migrate npm exec -- prisma migrate diff \
  --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code
compose run --rm --no-deps \
  --volume "$PWD/backend/test:/app/test:ro" \
  --env TEST_APP_URL --env TEST_BACKEND_URL \
  --env MEDIA_S3_ENDPOINT --env MEDIA_S3_BUCKET --env MEDIA_S3_REGION \
  --env MEDIA_S3_ACCESS_KEY_ID --env MEDIA_S3_SECRET_ACCESS_KEY migrate npm test

verify_media_store() {
  local test_object=00000000-0000-0000-0000-000000000001
  local media_command
  media_command=$(cat <<'JS'
const assert = require('node:assert/strict');
const { MediaStorage } = require('./dist/media/media-storage');
const [operation, id] = process.argv.slice(1);
const bytes = Buffer.from('object persistence fixture');
const storage = new MediaStorage();
(async () => {
  try {
    if (operation === 'write') await storage.put(id, bytes);
    else {
      assert.deepEqual(await storage.get(id), bytes);
      await storage.remove(id);
    }
  } finally {
    storage.onModuleDestroy();
  }
})().catch((error) => {
  console.error(error.name);
  process.exitCode = 1;
});
JS
)
  media_storage_test() {
    compose run --rm --no-deps \
      --env MEDIA_S3_ENDPOINT --env MEDIA_S3_BUCKET --env MEDIA_S3_REGION \
      --env MEDIA_S3_ACCESS_KEY_ID --env MEDIA_S3_SECRET_ACCESS_KEY \
      migrate node -e "$media_command" "$1" "$test_object"
  }
  media_storage_test write
  compose up -d --force-recreate --no-deps --wait --wait-timeout 90 media-store
  media_storage_test verify
  printf 'Editorial objects survived S3Mock container replacement.\n'
}
verify_media_store

source backend/test/restore-privacy.sh
verify_restore
verify_upgrade

url="http://$(compose port backend 3000)/health/ready"
backend_id="$(compose ps -q backend)"
status() {
  curl --silent --show-error --max-time 4 --output /dev/null --write-out '%{http_code}' "$url"
}
test "$(status)" = 200
compose stop --timeout 5 db
test "$(status)" = 503
test "$(curl --silent --show-error --max-time 4 "$url")" = '{"message":"Service Unavailable","statusCode":503}'
compose up -d --wait --wait-timeout 60 db
test "$(status)" = 200
test "$(compose ps -q backend)" = "$backend_id"
printf 'Readiness returned 200 -> 503 -> 200 without recreating the backend.\n'

compose rm -sf backend migrate
cat >"$override" <<'YAML'
services:
  migrate:
    environment:
      DATABASE_URL: postgresql://voluntrack_missing@db:5432/voluntrack
YAML
if compose -f "$override" up -d --no-build backend; then
  printf 'Expected the failing migration to block backend startup.\n' >&2
  exit 1
fi
compose logs --no-color migrate | grep -F 'P1000'
test -z "$(compose ps -q --status running backend)"
printf 'A failed migration blocked backend startup.\n'
