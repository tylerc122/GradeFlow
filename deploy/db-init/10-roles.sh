#!/bin/sh
# Runs once, when the db volume is first initialised (postgres image's docker-entrypoint-initdb.d).
#   gf_owner  owns the database and schema, runs migrations and restores
#   gf_app    what the API logs in as: row access only, granted by alembic/env.py after migrations
# The bootstrap superuser (postgres) stays inside this container.
set -eu
owner_pw=$(cat /run/secrets/db_owner_password)
app_pw=$(cat /run/secrets/db_app_password)

psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
  -v owner_pw="$owner_pw" -v app_pw="$app_pw" <<'SQL'
CREATE ROLE gf_owner LOGIN PASSWORD :'owner_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE gf_app LOGIN PASSWORD :'app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 20;
ALTER DATABASE gradeflow OWNER TO gf_owner;
REVOKE ALL ON DATABASE gradeflow FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE gradeflow TO gf_owner;
GRANT CONNECT ON DATABASE gradeflow TO gf_app;
REVOKE ALL ON DATABASE postgres FROM PUBLIC;
SQL

psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d gradeflow <<'SQL'
ALTER SCHEMA public OWNER TO gf_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO gf_app;
ALTER DEFAULT PRIVILEGES FOR ROLE gf_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO gf_app;
ALTER DEFAULT PRIVILEGES FOR ROLE gf_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO gf_app;
SQL
