#!/bin/sh
# Loads a plain-SQL pg_dump (like backup.sql, or a backup.sh .sql.gz) into an EMPTY database as
# the owner role, then runs the migrate service, so alembic ends at head and the app role's
# grants cover every table. Refuses if the database already has tables. Extra compose args last:
#   ./restore.sh ../backup.sql
#   ./restore.sh backups/gradeflow-20261201-120000.sql.gz -f docker-compose.yml -f docker-compose.dev.yml
set -eu
dump="$1"; shift
case "$dump" in /*) ;; *) dump="$PWD/$dump" ;; esac
cd "$(dirname "$0")"
[ -r "$dump" ] || { echo "can't read $dump" >&2; exit 1; }

# the api must not be running (it would hold connections / serve a half-loaded db)
docker compose "$@" stop api >/dev/null 2>&1 || true
docker compose "$@" up -d --wait db
tables=$(docker compose "$@" exec -T db psql -U gf_owner -d gradeflow -tAc \
  "select count(*) from information_schema.tables where table_schema='public'")
if [ "$tables" != "0" ]; then
  echo "database already has $tables tables, not restoring over it" >&2
  exit 1
fi

# a dump whose COPY rows lost their tab delimiters (copied through a terminal) fails here
case "$dump" in
  *.gz) gzip -dc "$dump" ;;
  *) cat "$dump" ;;
esac | docker compose "$@" exec -T db psql -U gf_owner -d gradeflow -v ON_ERROR_STOP=1 -q --single-transaction >/dev/null

echo "restored, migrating to head"
docker compose "$@" run --rm migrate
docker compose "$@" exec -T db psql -U gf_owner -d gradeflow -tAc "select 'alembic at ' || version_num from alembic_version"
