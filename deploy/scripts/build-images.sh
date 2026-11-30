#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
platform="${1:-linux/arm64}"
output="${2:?Supply an output directory outside the release source.}"
case "$platform" in linux/arm64|linux/amd64) ;; *) exit 2 ;; esac
mkdir -p "$output"
output="$(realpath "$output")"
revision="$(git rev-parse --verify HEAD)"

build() {
  local name="$1" context="$2" dockerfile="$3"
  shift 3
  docker buildx build --platform "$platform" --file "$dockerfile" --provenance=false --sbom=false \
    --label "org.opencontainers.image.revision=$revision" --tag "voluntrack-$name:$revision" \
    --output "type=oci,dest=$output/$name.tar" "$@" "$context"
}
build migrate backend backend/Dockerfile --target migrate
build backend backend backend/Dockerfile --target runtime
build frontend . frontend/Dockerfile

printf '%s\n' "$revision" > "$output/revision"
printf '%s\n' "$platform" > "$output/platform"
(
  cd "$output"
  sha256sum migrate.tar backend.tar frontend.tar revision platform > SHA256SUMS
)
