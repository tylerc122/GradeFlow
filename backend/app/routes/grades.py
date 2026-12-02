"""
Controls grade routes.

Every saved-calculation query is scoped by user_id from the session, so one user can never
read, change, or delete another's rows (they get a 404, same as a missing id).

Lists and dashboard stats only read the small `summary` column; raw_data and assignments are
only loaded when one calculation is opened.
"""
import json
import logging
import math
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import desc, func
from sqlalchemy.orm import Session, load_only
from starlette.concurrency import run_in_threadpool

from .. import config
from ..auth.session_manager import client_ip, session_manager
from ..database.database import get_db
from ..database.models import Category, SavedCalculation, User
from ..services.grade_parser import ParserBusy, parse_blackboard_grades
from ..services.openai_integration import openai_categorizer
from ..services.saved_shapes import (
    MAX_NAME_LEN,
    build_summary,
    check_total_size,
    clean_categories,
    clean_courses,
    clean_manual_grades,
    clean_number,
    clean_raw_data,
    clean_results,
    clean_str,
    finite,
)
from ..utils.timezone_utils import format_datetime_for_response

log = logging.getLogger("gradeflow.grades")

router = APIRouter()

MAX_HEADER_CATEGORIES = 50
MAX_CATEGORY_NAME_LEN = 100
MAX_SAVED_CALCS = 200      # grade calculations per user
MAX_SAVED_GPAS = 50        # GPA saves per user
WRITE_LIMIT = 120          # saves/updates/deletes per user...
WRITE_WINDOW = 600         # ...per 10 minutes
GRADE, GPA = "grade", "gpa"


def get_user_timezone(db: Session, user_id: int) -> str:
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        return "UTC"
    return user.timezone or "UTC"


def limit_writes(user_id: int):
    if session_manager.rate_limiter.hit(f"write:{user_id}", WRITE_LIMIT, WRITE_WINDOW):
        raise HTTPException(
            status_code=429,
            detail="You're saving very fast, wait a few minutes and try again",
            headers={"Retry-After": "60"},
        )


def check_room(db: Session, user_id: int, calc_type: str):
    cap = MAX_SAVED_GPAS if calc_type == GPA else MAX_SAVED_CALCS
    n = db.query(func.count(SavedCalculation.id)).filter(
        SavedCalculation.user_id == user_id, SavedCalculation.calc_type == calc_type
    ).scalar()
    if n >= cap:
        what = "GPA saves" if calc_type == GPA else "saved calculations"
        raise HTTPException(status_code=409, detail=f"You've hit the limit of {cap} {what}. Delete a few to save more.")


def _own(db: Session, calculation_id: int, user_id: int, calc_type: Optional[str] = None) -> Optional[SavedCalculation]:
    q = db.query(SavedCalculation).filter(
        SavedCalculation.id == calculation_id,
        SavedCalculation.user_id == user_id,
    )
    if calc_type:
        q = q.filter(SavedCalculation.calc_type == calc_type)
    return q.first()


def _light_rows(db: Session, user_id: int):
    """Grade calculations, newest first, loading only the summary columns."""
    return (
        db.query(SavedCalculation)
        .options(load_only(SavedCalculation.id, SavedCalculation.name, SavedCalculation.created_at,
                           SavedCalculation.summary))
        .filter(SavedCalculation.user_id == user_id, SavedCalculation.calc_type == GRADE)
        .order_by(desc(SavedCalculation.created_at), desc(SavedCalculation.id))
    )


def json_safe(value, depth: int = 0):
    """
    Stored JSON with every non-finite float turned into None. Postgres keeps 1e309 as a number and
    it loads back as inf, which the JSON encoder refuses, so one bad old row would 500 a whole list.
    """
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if depth > 20:
        return None
    if isinstance(value, dict):
        return {k: json_safe(v, depth + 1) for k, v in value.items()}
    if isinstance(value, list):
        return [json_safe(v, depth + 1) for v in value]
    return value


def _summary(calc: SavedCalculation) -> dict:
    s = calc.summary if isinstance(calc.summary, dict) else None
    if s is None:
        # rows written before summaries existed (the migration backfills these, this is a fallback)
        s = build_summary(calc.results, [])
    return s


def _light_payload(calc: SavedCalculation, tz: str) -> dict:
    s = _summary(calc)
    return {
        "id": calc.id,
        "name": calc.name,
        "created_at": format_datetime_for_response(calc.created_at, tz),
        "results": json_safe(_results_of(s)),
        "assignment_count": _count(s),
        "category_count": len(_cats(s)),
    }


def _categories_payload(calc: SavedCalculation) -> list[dict]:
    return [
        {"name": cat.name, "weight": finite(cat.weight) or 0, "assignments": json_safe(cat.assignments)}
        for cat in sorted(calc.categories, key=lambda c: c.id)
    ]


def _results_of(s: dict) -> dict:
    r = s.get("results") if isinstance(s, dict) else None
    return r if isinstance(r, dict) else {}


def _grade_value(s: dict) -> Optional[float]:
    """The overall grade as a finite float, or None. Old rows can hold strings, "nan" or huge numbers."""
    return finite(_results_of(s).get("overall_grade", 0) or 0)


def _shown_grade(s: dict):
    """overall_grade as the client sent it when that is a finite number or numeric string, else 0."""
    v = _results_of(s).get("overall_grade", 0)
    return v if finite(v) is not None else 0


def _cat_grade(cat) -> Optional[float]:
    return finite(cat.get("grade")) if isinstance(cat, dict) and cat.get("grade") is not None else None


def _cats(s: dict) -> list:
    c = s.get("categories") if isinstance(s, dict) else None
    return [x for x in c if isinstance(x, dict)] if isinstance(c, list) else []


def _count(s: dict) -> int:
    n = s.get("assignment_count", 0) if isinstance(s, dict) else 0
    return n if isinstance(n, int) and not isinstance(n, bool) and 0 <= n <= 10**6 else 0


@router.post("/calculate/raw",
    status_code=200,
    description="Calculate grades from raw Blackboard data")
async def calculate_grades_raw(
    request: Request,
    raw_data: str = Body(..., media_type="text/plain"),
    x_grade_categories: Optional[str] = Header(None),
    db: Session = Depends(get_db),
):
    session_manager.rate_limiter.limit_request(
        request, max_requests=config.RATE_LIMIT_CALCULATE, period=60, bucket="calculate"
    )
    if len(raw_data) > config.MAX_RAW_TEXT_CHARS:
        raise HTTPException(status_code=413, detail="Pasted text is too long")

    available_categories = None
    if x_grade_categories:
        try:
            parsed = json.loads(x_grade_categories)
        except (json.JSONDecodeError, RecursionError):
            parsed = None
        if (
            isinstance(parsed, list)
            and len(parsed) <= MAX_HEADER_CATEGORIES
            and all(isinstance(c, str) and 0 < len(c) <= MAX_CATEGORY_NAME_LEN for c in parsed)
        ):
            available_categories = parsed or None

    # OpenAI is only for signed-in users, charged to their IP /64 and their account. Anyone else
    # (and everyone while there's no API key) gets the rule-based categories
    quota_keys = None
    if available_categories and openai_categorizer.client is not None:
        user_id = await run_in_threadpool(session_manager.get_user_id, request, db)
        if user_id:
            quota_keys = [f"openai-ip:{client_ip(request)}", f"openai-user:{user_id}"]

    try:
        assignments = await parse_blackboard_grades(raw_data, available_categories, quota_keys)
    except ParserBusy:
        raise HTTPException(
            status_code=503,
            detail="GradeFlow is busy right now, try again in a few seconds",
            headers={"Retry-After": "5"},
        )
    except Exception:
        log.exception("grade parsing failed")
        raise HTTPException(status_code=400, detail="Couldn't parse the grades")

    if not assignments:
        raise HTTPException(
            status_code=400,
            detail="No valid assignments could be parsed from the input data"
        )

    total_points_earned = sum(a.score for a in assignments if a.status == "GRADED")
    total_points_possible = sum(a.total_points for a in assignments if a.status == "GRADED")
    overall_grade = (total_points_earned / total_points_possible * 100) if total_points_possible > 0 else 0
    if not all(math.isfinite(x) for x in (total_points_earned, total_points_possible, overall_grade)):
        raise HTTPException(status_code=400, detail="Those numbers are too large")

    return JSONResponse({
        "assignments": [a.model_dump(mode="json") for a in assignments],
        "overall_grade": overall_grade,
        "total_points_earned": total_points_earned,
        "total_points_possible": total_points_possible
    })



# grade calculations

@router.post("/save")
def save_calculation(
    calculation_data: dict = Body(...),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    limit_writes(user_id)
    check_total_size(calculation_data)
    name = clean_str(calculation_data.get("name"), "name", MAX_NAME_LEN, default="Unnamed Calculation")
    raw_data = clean_raw_data(calculation_data.get("raw_data"), "")
    categories = clean_categories(calculation_data.get("categories"))
    results = {
        "overall_grade": clean_number(calculation_data.get("overall_grade"), "overall_grade"),
        "total_points_earned": clean_number(calculation_data.get("total_points_earned"), "total_points_earned"),
        "total_points_possible": clean_number(calculation_data.get("total_points_possible"), "total_points_possible"),
        "calculation_mode": clean_str(calculation_data.get("calculation_mode"), "calculation_mode", 32, default="blackboard"),
        "manual_grades": clean_manual_grades(calculation_data.get("manualGrades")),
    }
    check_room(db, user_id, GRADE)

    try:
        new_calculation = SavedCalculation(
            user_id=user_id, name=name, raw_data=raw_data, results=results,
            calc_type=GRADE, summary=build_summary(results, categories),
        )
        db.add(new_calculation)
        db.flush()
        for cat in categories:
            db.add(Category(calculation_id=new_calculation.id, **cat))
        db.commit()
    except Exception:
        db.rollback()
        log.exception("failed to save calculation for user %s", user_id)
        raise HTTPException(status_code=500, detail="Failed to save calculation")

    return JSONResponse({
        "id": new_calculation.id,
        "message": "Calculation saved successfully"
    })

@router.get("/saved")
def get_saved_calculations(
    limit: int = Query(MAX_SAVED_CALCS, ge=1, le=MAX_SAVED_CALCS),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    """Lightweight rows, newest first: no raw_data or assignments (GET /{id} has those)."""
    tz = get_user_timezone(db, user_id)
    rows = _light_rows(db, user_id).offset(offset).limit(limit).all()
    return [_light_payload(calc, tz) for calc in rows]

@router.get("/dashboard/stats")
def get_dashboard_stats(
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    tz = get_user_timezone(db, user_id)
    calculations = _light_rows(db, user_id).all()
    if not calculations:
        return {
            "latest_grade": None,
            "average_grade": None,
            "total_assignments": 0,
            "grade_history": [],
            "category_averages": {}
        }

    total_grades = 0.0
    total_assignments = 0
    grade_history = []
    sums: dict = {}
    counts: dict = {}
    for calc in calculations:
        s = _summary(calc)
        grade_history.append({
            "date": format_datetime_for_response(calc.created_at, tz),
            "grade": _shown_grade(s),
        })
        total_grades += _grade_value(s) or 0
        total_assignments += _count(s)
        for cat in _cats(s):
            name = str(cat.get("name") or "")
            sums.setdefault(name, 0.0)
            counts.setdefault(name, 0)
            g = _cat_grade(cat)
            if g is not None:
                sums[name] += g
                counts[name] += 1

    def _avg(total, n):
        v = total / n if n else 0
        return v if math.isfinite(v) else 0

    return {
        "latest_grade": _shown_grade(_summary(calculations[0])),
        "average_grade": _avg(total_grades, len(calculations)),
        "total_assignments": total_assignments,
        "grade_history": grade_history,
        "category_averages": {n: _avg(sums[n], counts[n]) for n in sums},
    }

@router.get("/dashboard/recent")
def get_recent_calculations(
    limit: int = Query(3, ge=1, le=50),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    tz = get_user_timezone(db, user_id)
    return [_light_payload(calc, tz) for calc in _light_rows(db, user_id).limit(limit).all()]

@router.get("/dashboard/trends")
def get_grade_trends(
    days: int = Query(30, ge=1, le=3650),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    tz = get_user_timezone(db, user_id)
    start_date = datetime.utcnow() - timedelta(days=days)
    calculations = (
        _light_rows(db, user_id)
        .filter(SavedCalculation.created_at >= start_date)
        .order_by(None)
        .order_by(SavedCalculation.created_at, SavedCalculation.id)
        .all()
    )
    grade_trends = []
    category_trends: dict = {}
    for calc in calculations:
        s = _summary(calc)
        date = format_datetime_for_response(calc.created_at, tz)
        grade_trends.append({"date": date, "grade": _shown_grade(s)})
        for cat in _cats(s):
            g = _cat_grade(cat)
            category_trends.setdefault(str(cat.get("name") or ""), []).append(
                {"date": date, "grade": g if g is not None else 0}
            )
    return {"overall_trend": grade_trends, "category_trends": category_trends}


# GPA

def _gpa_results(gpa_data: dict) -> dict:
    return {
        "calculation_type": "gpa",
        "overall_gpa": clean_number(gpa_data.get("overallGPA"), "overallGPA", "0.00"),
        "major_gpa": clean_number(gpa_data.get("majorGPA"), "majorGPA", "0.00"),
        "courses": clean_courses(gpa_data.get("courses"), "courses"),
        "major_courses": clean_courses(gpa_data.get("majorCourses"), "majorCourses"),
    }


def _gpa_payload(calc: SavedCalculation, timezone_str: str) -> dict:
    results = calc.results if isinstance(calc.results, dict) else {}
    return {
        "id": calc.id,
        "name": calc.name,
        "created_at": format_datetime_for_response(calc.created_at, timezone_str),
        "overallGPA": json_safe(results.get("overall_gpa", "0.00")),
        "majorGPA": json_safe(results.get("major_gpa", "0.00")),
        "courses": json_safe(results.get("courses", [])),
        "majorCourses": json_safe(results.get("major_courses", []))
    }


@router.post("/gpa/save")
def save_gpa_calculation(
    gpa_data: dict = Body(...),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    limit_writes(user_id)
    check_total_size(gpa_data)
    name = clean_str(gpa_data.get("name"), "name", MAX_NAME_LEN, default="Unnamed GPA")
    results = _gpa_results(gpa_data)
    check_room(db, user_id, GPA)
    try:
        new_calculation = SavedCalculation(user_id=user_id, name=name, raw_data="", results=results, calc_type=GPA)
        db.add(new_calculation)
        db.commit()
    except Exception:
        db.rollback()
        log.exception("failed to save GPA for user %s", user_id)
        raise HTTPException(status_code=500, detail="Failed to save GPA calculation")

    return JSONResponse({
        "id": new_calculation.id,
        "message": "GPA calculation saved successfully"
    })

@router.get("/gpa/saved")
def get_saved_gpa_calculations(
    limit: int = Query(MAX_SAVED_GPAS, ge=1, le=MAX_SAVED_GPAS),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    """Newest first. Each GPA is bounded (100 courses of short fields), so these stay small."""
    tz = get_user_timezone(db, user_id)
    rows = (
        db.query(SavedCalculation)
        .filter(SavedCalculation.user_id == user_id, SavedCalculation.calc_type == GPA)
        .order_by(desc(SavedCalculation.created_at), desc(SavedCalculation.id))
        .offset(offset).limit(limit).all()
    )
    return [_gpa_payload(calc, tz) for calc in rows]

@router.get("/gpa/{calculation_id}")
def get_gpa_calculation(
    calculation_id: int,
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    calculation = _own(db, calculation_id, user_id, GPA)
    if not calculation:
        raise HTTPException(status_code=404, detail="GPA calculation not found or unauthorized")
    return _gpa_payload(calculation, get_user_timezone(db, user_id))

@router.put("/gpa/{calculation_id}")
def update_gpa_calculation(
    calculation_id: int,
    gpa_data: dict = Body(...),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    limit_writes(user_id)
    calculation = _own(db, calculation_id, user_id, GPA)
    if not calculation:
        raise HTTPException(status_code=404, detail="GPA calculation not found or unauthorized")
    check_total_size(gpa_data)
    name = clean_str(gpa_data.get("name"), "name", MAX_NAME_LEN, default=calculation.name)
    results = _gpa_results(gpa_data)
    try:
        calculation.name = name
        calculation.results = results
        db.commit()
    except Exception:
        db.rollback()
        log.exception("failed to update GPA %s", calculation_id)
        raise HTTPException(status_code=500, detail="Failed to update GPA calculation")

    return JSONResponse({
        "id": calculation.id,
        "message": "GPA calculation updated successfully"
    })

@router.delete("/gpa/{calculation_id}")
def delete_gpa_calculation(
    calculation_id: int,
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    limit_writes(user_id)
    calculation = _own(db, calculation_id, user_id, GPA)
    if not calculation:
        raise HTTPException(status_code=404, detail="GPA calculation not found or unauthorized")
    try:
        db.query(Category).filter(Category.calculation_id == calculation_id).delete(synchronize_session=False)
        db.delete(calculation)
        db.commit()
    except Exception:
        db.rollback()
        log.exception("failed to delete GPA %s", calculation_id)
        raise HTTPException(status_code=500, detail="Failed to delete GPA calculation")

    return JSONResponse({"message": "GPA calculation deleted successfully"})


# one grade calculation (these come last so /saved, /dashboard/... and /gpa/... match first)

@router.get("/{calculation_id}")
def get_calculation(
    calculation_id: int,
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    calculation = _own(db, calculation_id, user_id, GRADE)
    if not calculation:
        raise HTTPException(status_code=404, detail="Calculation not found or unauthorized")
    return {
        "id": calculation.id,
        "name": calculation.name,
        "created_at": format_datetime_for_response(calculation.created_at, get_user_timezone(db, user_id)),
        "raw_data": calculation.raw_data,
        "results": json_safe(calculation.results),
        "categories": _categories_payload(calculation),
    }

@router.delete("/{calculation_id}")
def delete_calculation(
    calculation_id: int,
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    limit_writes(user_id)
    calculation = _own(db, calculation_id, user_id, GRADE)
    if not calculation:
        raise HTTPException(status_code=404, detail="Calculation not found or unauthorized")
    try:
        db.query(Category).filter(Category.calculation_id == calculation_id).delete(synchronize_session=False)
        db.delete(calculation)
        db.commit()
    except Exception:
        db.rollback()
        log.exception("failed to delete calculation %s", calculation_id)
        raise HTTPException(status_code=500, detail="Failed to delete calculation")
    return {"message": "Calculation deleted successfully"}

@router.put("/{calculation_id}")
def update_calculation(
    calculation_id: int,
    calculation_data: dict = Body(...),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    limit_writes(user_id)
    calculation = _own(db, calculation_id, user_id, GRADE)
    if not calculation:
        raise HTTPException(status_code=404, detail="Calculation not found or unauthorized")

    check_total_size(calculation_data)
    name = clean_str(calculation_data.get("name"), "name", MAX_NAME_LEN, default=calculation.name)
    raw_data = clean_raw_data(calculation_data.get("raw_data"), calculation.raw_data or "")
    results = clean_results(calculation_data["results"]) if "results" in calculation_data else calculation.results
    if "categories" in calculation_data:
        categories = clean_categories(calculation_data.get("categories"))
    else:
        categories = [{"name": c.name, "weight": c.weight, "assignments": c.assignments} for c in calculation.categories]

    try:
        calculation.name = name
        calculation.raw_data = raw_data
        calculation.results = results
        calculation.summary = build_summary(results, categories)
        db.query(Category).filter(Category.calculation_id == calculation_id).delete(synchronize_session=False)
        db.flush()
        for cat in categories:
            db.add(Category(calculation_id=calculation_id, **cat))
        db.commit()
        db.refresh(calculation)
    except Exception:
        db.rollback()
        log.exception("failed to update calculation %s", calculation_id)
        raise HTTPException(status_code=500, detail="Failed to update calculation")

    return {
        "id": calculation.id,
        "name": calculation.name,
        "raw_data": calculation.raw_data,
        "results": json_safe(calculation.results),
        "categories": _categories_payload(calculation),
    }
