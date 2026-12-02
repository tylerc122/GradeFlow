"""
The assignment shape the parser returns.
"""
from datetime import datetime

from pydantic import BaseModel


class Assignment(BaseModel):
    name: str
    assignment_type: str | None = None
    date_graded: datetime | None = None
    status: str
    score: float
    total_points: float
    suggested_category: str | None = None
    category_confidence: float | None = None
    match_reasons: list[str] | None = None
