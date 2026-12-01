"""emails are case-insensitive: store them lowercase, unique on lower(email)

Revision ID: a3c5e7f9b201
Revises: 7b1e2c4d9a10
Create Date: 2026-12-01 16:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'a3c5e7f9b201'
down_revision: Union[str, None] = '7b1e2c4d9a10'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    dupes = conn.execute(sa.text(
        "select count(*) from (select lower(email) from users where email is not null "
        "group by 1 having count(*) > 1) d"
    )).scalar()
    if dupes:
        # two accounts differ only by case: a person has to decide, never merge silently
        raise RuntimeError(f"{dupes} emails exist in more than one case, resolve them by hand first")
    op.execute("update users set email = lower(email) where email <> lower(email)")
    op.create_index('ix_users_email_lower', 'users', [sa.text('lower(email)')], unique=True)


def downgrade() -> None:
    op.drop_index('ix_users_email_lower', table_name='users')
