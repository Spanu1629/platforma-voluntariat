#!/usr/bin/env bash
set -euo pipefail

dnf install -y amazon-ecr-credential-helper
if ! docker compose version </dev/null >/dev/null 2>&1; then
  archive="$(mktemp -d)"
  trap 'rm -rf -- "$archive"' EXIT
  case "$(uname -m)" in aarch64|x86_64) ;; *) exit 2 ;; esac
  artifact="docker-compose-linux-$(uname -m)"
  base=https://github.com/docker/compose/releases/download/v5.6.1
  curl -fsSL --retry 2 "$base/$artifact" -o "$archive/$artifact"
  curl -fsSL --retry 2 "$base/$artifact.sha256" -o "$archive/checksums"
  checksum="$(awk 'NR == 1 {print $1}' "$archive/checksums")"
  [[ "$checksum" =~ ^[a-f0-9]{64}$ ]]
  printf '%s  %s\n' "$checksum" "$archive/$artifact" | sha256sum --strict -c -
  install -D -m 0755 "$archive/$artifact" /usr/local/lib/docker/cli-plugins/docker-compose
fi

install -d -m 0700 /opt/voluntrack/docker-config
printf '{"credsStore":"ecr-login"}\n' > /opt/voluntrack/docker-config/config.json
