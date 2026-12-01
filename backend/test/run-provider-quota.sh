#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
quota_container="voluntrack-quota-test-$$"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
cleanup() { docker rm -f "$quota_container" >/dev/null 2>&1 || :; }
trap cleanup EXIT

docker run --detach --rm --name "$quota_container" -e POSTGRES_PASSWORD \
  -p 127.0.0.1::5432 postgres:17-bookworm >/dev/null
for attempt in {1..25}; do
  if docker exec "$quota_container" pg_isready -q -h 127.0.0.1 -U postgres; then break; fi
  sleep 1
done
test_address="$(docker port "$quota_container" 5432/tcp)"
psql() { docker exec -i "$quota_container" psql --no-psqlrc -q -v ON_ERROR_STOP=1 -U postgres "$@"; }
psql < deploy/sql/provider-quota.sql
psql <<'SQL'
CREATE ROLE test_stage LOGIN;
CREATE ROLE test_presentation LOGIN;
GRANT USAGE ON SCHEMA provider_quota TO test_stage, test_presentation;
GRANT EXECUTE ON FUNCTION provider_quota.reserve(text, text, uuid, integer) TO test_stage, test_presentation;
INSERT INTO provider_quota.namespaces VALUES ('test_stage', 'stage'), ('test_presentation', 'presentation');
SQL
export TEST_PROVIDER_QUOTA_URL="postgresql://postgres:${POSTGRES_PASSWORD}@${test_address}/postgres"
for stage in stage presentation; do
  stage_password="$(openssl rand -hex 24)"
  printf "ALTER ROLE test_%s PASSWORD '%s';\n" "$stage" "$stage_password" | psql
  export "TEST_PROVIDER_QUOTA_${stage^^}_URL=postgresql://test_${stage}:${stage_password}@${test_address}/postgres"
done

cd backend
npm test -- --runTestsByPath test/provider-quota.integration.test.js
