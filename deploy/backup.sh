#!/bin/sh
# Dumps the GradeFlow database to deploy/backups/gradeflow-<timestamp>.sql.gz (0600).
# Pull it off the box with e.g.:  scp cygnus:apps/gradeflow/deploy/backups/<file> .
# Keeps the newest $KEEP dumps (default 30). Extra compose args are passed through:
#   ./backup.sh                                                  # prod stack
#   ./backup.sh -f docker-compose.yml -f docker-compose.dev.yml  # dev stack
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p backups
chmod 700 backups
out="backups/gradeflow-$(date -u +%Y%m%d-%H%M%S).sql.gz"
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT
docker compose "$@" exec -T db pg_dump -U gf_owner -d gradeflow --no-owner --no-privileges \
  | gzip -9 > "$tmp"
# a dump that ended early is truncated gzip or has no completion line
gzip -t "$tmp"
gzip -dc "$tmp" | tail -n 5 | grep -q "PostgreSQL database dump complete"
mv "$tmp" "$out"
trap - EXIT
ls -1t backups/gradeflow-*.sql.gz | tail -n +"$(( ${KEEP:-30} + 1 ))" | xargs -r rm -f
echo "wrote $out ($(du -h "$out" | cut -f1))"
