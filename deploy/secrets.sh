#!/bin/sh
# Manages the stack's secrets as files (Docker secrets), never env vars.
#
#   ./secrets.sh init               generate any missing passwords/keys, then apply
#   ./secrets.sh set NAME < file    store one value from stdin (e.g. tunnel_token, google_client_secret), then apply
#   ./secrets.sh show NAME          print one value (e.g. gf_proxy_secret, to paste into Vercel)
#   ./secrets.sh apply              re-render the per-container copies
#
# secrets/src/NAME   the values, owned by you, 0600, in a 0700 dir
# secrets/run/NAME   what compose mounts: one copy per consumer, owned by that container's uid,
#                    0400, so e.g. the API can't read the tunnel token or the Postgres superuser password
#
# Names: pg_superuser_password pg_owner_password pg_app_password secret_key gf_proxy_secret
#        google_client_secret openai_api_key tunnel_token
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p secrets/src secrets/run
chmod 700 secrets secrets/src secrets/run

HELPER_IMAGE=postgres:17.12@sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9
GENERATED="pg_superuser_password pg_owner_password pg_app_password secret_key gf_proxy_secret"
OPTIONAL="google_client_secret openai_api_key tunnel_token"

valid_name() {
  for n in $GENERATED $OPTIONAL; do [ "$n" = "$1" ] && return 0; done
  echo "unknown secret name: $1" >&2; exit 1
}

apply() {
  for n in $OPTIONAL; do [ -f "secrets/src/$n" ] || : > "secrets/src/$n"; done
  # consumer copy  <- source  : uid
  docker run --rm --network none --user 0 --entrypoint sh \
    -v "$PWD/secrets/src:/src:ro" -v "$PWD/secrets/run:/run-secrets" "$HELPER_IMAGE" -c '
      set -eu
      put() { cp "/src/$2" "/run-secrets/$1.tmp"; chown "$3:$3" "/run-secrets/$1.tmp"; chmod 0400 "/run-secrets/$1.tmp"; mv -f "/run-secrets/$1.tmp" "/run-secrets/$1"; }
      put db_postgres_password     pg_superuser_password 999
      put db_owner_password        pg_owner_password     999
      put db_app_password          pg_app_password       999
      put migrate_db_password      pg_owner_password     10001
      put api_db_password          pg_app_password       10001
      put api_secret_key           secret_key            10001
      put api_proxy_secret         gf_proxy_secret       10001
      put api_google_client_secret google_client_secret  10001
      put api_openai_api_key       openai_api_key        10001
      put tunnel_token             tunnel_token          65532
    '
  echo "secrets applied"
}

case "${1:-}" in
  init)
    for n in $GENERATED; do
      # hex only, so they're safe in URLs and SQL without escaping
      [ -s "secrets/src/$n" ] || openssl rand -hex 32 > "secrets/src/$n"
    done
    apply ;;
  set)
    valid_name "${2:?name}"
    tr -d '\r\n' > "secrets/src/$2.tmp"; mv -f "secrets/src/$2.tmp" "secrets/src/$2"
    apply ;;
  show)
    valid_name "${2:?name}"; cat "secrets/src/$2"; echo ;;
  apply) apply ;;
  *) sed -n '2,16p' "$0"; exit 1 ;;
esac
