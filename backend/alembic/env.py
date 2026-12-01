import os
import re
from logging.config import fileConfig
from sqlalchemy import engine_from_config
from sqlalchemy import pool, text
from alembic import context

# only the database settings matter here, so the migration container doesn't need the app's secrets
os.environ.setdefault("GF_MIGRATIONS_ONLY", "1")
from app.database.database import SQLALCHEMY_DATABASE_URL
from app.database.models import Base

# Alembic Config object
config = context.config

# Interpret the config file for Python logging
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Set the database URL in the alembic configuration
# configparser treats % as interpolation, so escape it (url-encoded passwords)
config.set_main_option("sqlalchemy.url", SQLALCHEMY_DATABASE_URL.replace("%", "%%"))

# Add your model's MetaData object here for 'autogenerate' support
target_metadata = Base.metadata

def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()

def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        context.configure(
            connection=connection, target_metadata=target_metadata
        )

        with context.begin_transaction():
            context.run_migrations()
            grant_app_role(connection)


def grant_app_role(connection) -> None:
    """
    Migrations run as the owner role; the API runs as APP_DB_ROLE, which only gets row access
    (select/insert/update/delete) on the app's tables and use of their sequences, nothing on
    alembic_version, and can't create or alter anything. Re-applied after every migration run,
    so tables from a restore or a new migration are always covered.
    """
    role = os.getenv("APP_DB_ROLE", "").strip()
    if not role:
        return
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", role):
        raise SystemExit("APP_DB_ROLE must be a plain lowercase role name")
    for stmt in (
        f"GRANT USAGE ON SCHEMA public TO {role}",
        f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {role}",
        f"REVOKE ALL ON TABLE public.alembic_version FROM {role}",
        f"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {role}",
    ):
        connection.execute(text(stmt))


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()