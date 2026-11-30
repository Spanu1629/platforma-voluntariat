#!/usr/bin/env bash

stack=voluntrack-demo
region=eu-north-1
aws_cmd() { aws --region "$region" --no-cli-pager "$@"; }
read_parameter() {
  local value
  value="$(aws_cmd ssm get-parameter --with-decryption --name "/$stack/$1" --query 'Parameter.Value' --output text)"
  [[ -n "$value" && "$value" != None ]] || return 1
  printf '%s' "$value"
}

prepare_trust() {
  if [[ ! -s rds-ca.pem ]]; then
    curl --fail --silent --show-error --proto '=https' --tlsv1.2 --output rds-ca.pem \
      https://truststore.pki.rds.amazonaws.com/eu-north-1/eu-north-1-bundle.pem
    openssl x509 -in rds-ca.pem -noout
    chmod 0644 rds-ca.pem
  fi
}

database_host() {
  local host
  host="$(read_parameter "config/$1-host")"
  [[ "$host" =~ ^[a-z0-9.-]+\.eu-north-1\.rds\.amazonaws\.com$ ]] || return 1
  printf '%s' "$host"
}
