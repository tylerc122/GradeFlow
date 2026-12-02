"""saved_calculations get calc_type + summary, so lists and stats don't load every assignment

Revision ID: c4d6e8f0a312
Revises: a3c5e7f9b201
Create Date: 2026-12-01 16:30:00

"""
import json
import math
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'c4d6e8f0a312'
down_revision: Union[str, None] = 'a3c5e7f9b201'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# a frozen copy of app.services.saved_shapes.build_summary as of this migration
def _num(v):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def _category_grade(assignments):
    earned = possible = 0.0
    for a in assignments or []:
        if not isinstance(a, dict):
            continue
        s, t = _num(a.get("score", 0) or 0), _num(a.get("total_points", 0) or 0)
        if s is None or t is None:
            continue
        earned += s
        possible += t
    return (earned / possible * 100) if possible > 0 else None


def _summary(results, categories):
    results = results if isinstance(results, dict) else {}
    manual = results.get("manual_grades") if isinstance(results.get("manual_grades"), list) else []
    first = manual[0] if manual and isinstance(manual[0], dict) else {}
    light = {
        "overall_grade": results.get("overall_grade", 0),
        "total_points_earned": results.get("total_points_earned", 0),
        "total_points_possible": results.get("total_points_possible", 0),
        "calculation_mode": results.get("calculation_mode", "blackboard"),
        "has_letter_grades": bool(results.get("has_letter_grades") or first.get("isLetter")),
    }
    if results.get("what_if_grade") is not None:
        light["what_if_grade"] = results.get("what_if_grade")
    cats, total = [], 0
    for name, assignments in categories:
        assignments = assignments if isinstance(assignments, list) else []
        real = sum(1 for a in assignments if isinstance(a, dict) and not a.get("isHypothetical"))
        total += real
        cats.append({"name": str(name or "")[:200], "grade": _category_grade(assignments), "assignment_count": real})
    return {"results": light, "assignment_count": total, "categories": cats}


def upgrade() -> None:
    op.add_column('saved_calculations', sa.Column('calc_type', sa.String(length=16), nullable=False, server_default='grade'))
    op.add_column('saved_calculations', sa.Column('summary', sa.JSON(), nullable=True))
    op.create_index('ix_saved_calculations_user_type_created', 'saved_calculations',
                    ['user_id', 'calc_type', 'created_at'], unique=False)
    op.create_index(op.f('ix_categories_calculation_id'), 'categories', ['calculation_id'], unique=False)

    conn = op.get_bind()
    conn.execute(sa.text(
        "update saved_calculations set calc_type = 'gpa' where (results::jsonb ->> 'calculation_type') = 'gpa'"
    ))
    rows = conn.execute(sa.text(
        "select id, results from saved_calculations where calc_type = 'grade'"
    )).fetchall()
    for calc_id, results in rows:
        if isinstance(results, str):
            results = json.loads(results)
        cats = conn.execute(sa.text(
            "select name, assignments from categories where calculation_id = :id order by id"
        ), {"id": calc_id}).fetchall()
        cats = [(n, json.loads(a) if isinstance(a, str) else a) for n, a in cats]
        conn.execute(
            sa.text("update saved_calculations set summary = cast(:s as json) where id = :id"),
            {"s": json.dumps(_summary(results, cats)), "id": calc_id},
        )


def downgrade() -> None:
    op.drop_index(op.f('ix_categories_calculation_id'), table_name='categories')
    op.drop_index('ix_saved_calculations_user_type_created', table_name='saved_calculations')
    op.drop_column('saved_calculations', 'summary')
    op.drop_column('saved_calculations', 'calc_type')
