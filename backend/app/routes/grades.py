"""
Controls grade routes.

Every saved-calculation query is scoped by user_id from the session, so one user can never
read, change, or delete another's rows (they get a 404, same as a missing id).
"""
import json
import logging
import math
from datetime import datetime, timedelta
from typing import Any, Optional

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import desc
from sqlalchemy.orm import Session

from .. import config
from ..auth.session_manager import session_manager
from ..database.database import get_db
from ..database.models import Category, SavedCalculation, User
from ..services.grade_parser import ParserBusy, parse_blackboard_grades
from ..utils.timezone_utils import format_datetime_for_response

log = logging.getLogger("gradeflow.grades")

router = APIRouter()

MAX_NAME_LEN = 200
MAX_CATEGORIES = 100
MAX_ASSIGNMENTS_PER_CATEGORY = 2000
MAX_HEADER_CATEGORIES = 50
MAX_CATEGORY_NAME_LEN = 100


def bad_request(detail: str):
    raise HTTPException(status_code=400, detail=detail)


def get_user_timezone(db: Session, user_id: int) -> str:
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        return "UTC"
    return user.timezone or "UTC"


def _is_gpa(calc: SavedCalculation) -> bool:
    return bool(calc.results) and isinstance(calc.results, dict) and calc.results.get("calculation_type") == "gpa"


def _own_calculation(db: Session, calculation_id: int, user_id: int) -> Optional[SavedCalculation]:
    return db.query(SavedCalculation).filter(
        SavedCalculation.id == calculation_id,
        SavedCalculation.user_id == user_id,
    ).first()


def _clean_name(value: Any, default: str) -> str:
    if value is None:
        return default
    if not isinstance(value, str):
        bad_request("name must be a string")
    if len(value) > MAX_NAME_LEN:
        bad_request(f"name is too long ({MAX_NAME_LEN} characters max)")
    return value


def _clean_raw_data(value: Any, default: str) -> str:
    if value is None:
        return default
    if not isinstance(value, str):
        bad_request("raw_data must be a string")
    if len(value) > config.MAX_RAW_TEXT_CHARS:
        bad_request("raw_data is too long")
    return value


def _number(value: Any, default: float = 0) -> Any:
    """Numbers stay numbers, numeric strings are allowed (the frontend sends some), anything else is rejected."""
    if value is None:
        return default
    if isinstance(value, bool):
        bad_request("expected a number")
    if isinstance(value, int) and abs(value) > 10**15:
        bad_request("expected a smaller number")
    if isinstance(value, (int, float)):
        if not math.isfinite(value):
            bad_request("expected a finite number")
        return value
    if isinstance(value, str) and len(value) <= 32:
        try:
            if math.isfinite(float(value)):
                return value
        except ValueError:
            pass
    bad_request("expected a number")


def _clean_categories(raw: Any) -> list[dict]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        bad_request("categories must be a list")
    if len(raw) > MAX_CATEGORIES:
        bad_request(f"too many categories ({MAX_CATEGORIES} max)")
    cleaned = []
    for cat in raw:
        if not isinstance(cat, dict):
            bad_request("each category must be an object")
        name = cat.get("name", "")
        if not isinstance(name, str) or len(name) > MAX_NAME_LEN:
            bad_request("category name must be a short string")
        weight = cat.get("weight", 0)
        if weight is None:
            weight = 0
        if isinstance(weight, bool) or not isinstance(weight, (int, float, str)):
            bad_request("category weight must be a number")
        try:
            weight = float(weight)
        except (ValueError, OverflowError):
            bad_request("category weight must be a number")
        if not math.isfinite(weight):
            bad_request("category weight must be a number")
        assignments = cat.get("assignments", [])
        if assignments is None:
            assignments = []
        if not isinstance(assignments, list) or len(assignments) > MAX_ASSIGNMENTS_PER_CATEGORY:
            bad_request("category assignments must be a list")
        if not all(isinstance(a, dict) for a in assignments):
            bad_request("each assignment must be an object")
        cleaned.append({"name": name, "weight": weight, "assignments": assignments})
    return cleaned


def _list_or_empty(value: Any, field: str) -> list:
    if value is None:
        return []
    if not isinstance(value, list):
        bad_request(f"{field} must be a list")
    return value


def _categories_payload(calc: SavedCalculation) -> list[dict]:
    return [
        {"name": cat.name, "weight": cat.weight, "assignments": cat.assignments}
        for cat in calc.categories
    ]


def _category_grade(assignments) -> Optional[float]:
    earned = possible = 0.0
    for a in assignments or []:
        if not isinstance(a, dict):
            continue
        try:
            earned += float(a.get("score", 0) or 0)
            possible += float(a.get("total_points", 0) or 0)
        except (TypeError, ValueError):
            continue
    return (earned / possible * 100) if possible > 0 else None


def _overall(calc: SavedCalculation) -> Any:
    results = calc.results if isinstance(calc.results, dict) else {}
    return results.get("overall_grade", 0)


@router.post("/calculate/raw",
    status_code=200,
    description="Calculate grades from raw Blackboard data")
async def calculate_grades_raw(
    request: Request,
    raw_data: str = Body(..., media_type="text/plain"),
    x_grade_categories: Optional[str] = Header(None)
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

    try:
        assignments = await parse_blackboard_grades(raw_data, available_categories)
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

@router.post("/save")
def save_calculation(
    calculation_data: dict = Body(...),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    name = _clean_name(calculation_data.get("name"), "Unnamed Calculation")
    raw_data = _clean_raw_data(calculation_data.get("raw_data"), "")
    categories = _clean_categories(calculation_data.get("categories"))
    mode = calculation_data.get("calculation_mode", "blackboard")
    if not isinstance(mode, str) or len(mode) > 32:
        bad_request("calculation_mode must be a short string")
    results = {
        "overall_grade": _number(calculation_data.get("overall_grade")),
        "total_points_earned": _number(calculation_data.get("total_points_earned")),
        "total_points_possible": _number(calculation_data.get("total_points_possible")),
        "calculation_mode": mode,
        "manual_grades": _list_or_empty(calculation_data.get("manualGrades"), "manualGrades"),
    }

    try:
        new_calculation = SavedCalculation(user_id=user_id, name=name, raw_data=raw_data, results=results)
        db.add(new_calculation)
        db.flush()
        for cat in categories:
            db.add(Category(calculation_id=new_calculation.id, **cat))
        db.commit()
        db.refresh(new_calculation)
    except Exception:
        db.rollback()
        log.exception("failed to save calculation for user %s", user_id)
        raise HTTPException(status_code=500, detail="Failed to save calculation")

    return JSONResponse({
        "id": new_calculation.id,
        "message": "Calculation saved successfully"
    })


def _gpa_results(gpa_data: dict) -> dict:
    return {
        "calculation_type": "gpa",
        "overall_gpa": _number(gpa_data.get("overallGPA"), "0.00"),
        "major_gpa": _number(gpa_data.get("majorGPA"), "0.00"),
        "courses": _list_or_empty(gpa_data.get("courses"), "courses"),
        "major_courses": _list_or_empty(gpa_data.get("majorCourses"), "majorCourses"),
    }


def _gpa_payload(calc: SavedCalculation, timezone_str: str) -> dict:
    return {
        "id": calc.id,
        "name": calc.name,
        "created_at": format_datetime_for_response(calc.created_at, timezone_str),
        "overallGPA": calc.results.get("overall_gpa", "0.00"),
        "majorGPA": calc.results.get("major_gpa", "0.00"),
        "courses": calc.results.get("courses", []),
        "majorCourses": calc.results.get("major_courses", [])
    }


@router.post("/gpa/save")
def save_gpa_calculation(
    gpa_data: dict = Body(...),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    name = _clean_name(gpa_data.get("name"), "Unnamed GPA")
    results = _gpa_results(gpa_data)
    try:
        new_calculation = SavedCalculation(user_id=user_id, name=name, raw_data="", results=results)
        db.add(new_calculation)
        db.commit()
        db.refresh(new_calculation)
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
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    timezone_str = get_user_timezone(db, user_id)
    calculations = db.query(SavedCalculation).filter(SavedCalculation.user_id == user_id).all()
    return [_gpa_payload(calc, timezone_str) for calc in calculations if _is_gpa(calc)]

@router.get("/gpa/{calculation_id}")
def get_gpa_calculation(
    calculation_id: int,
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    calculation = _own_calculation(db, calculation_id, user_id)
    if not calculation:
        raise HTTPException(status_code=404, detail="GPA calculation not found or unauthorized")
    if not _is_gpa(calculation):
        raise HTTPException(status_code=404, detail="Not a valid GPA calculation")
    return _gpa_payload(calculation, get_user_timezone(db, user_id))

@router.put("/gpa/{calculation_id}")
def update_gpa_calculation(
    calculation_id: int,
    gpa_data: dict = Body(...),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    calculation = _own_calculation(db, calculation_id, user_id)
    if not calculation:
        raise HTTPException(status_code=404, detail="GPA calculation not found or unauthorized")
    if not _is_gpa(calculation):
        raise HTTPException(status_code=404, detail="Not a valid GPA calculation")

    name = _clean_name(gpa_data.get("name"), calculation.name)
    results = _gpa_results(gpa_data)
    try:
        calculation.name = name
        calculation.results = results
        db.commit()
        db.refresh(calculation)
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
    calculation = _own_calculation(db, calculation_id, user_id)
    if not calculation:
        raise HTTPException(status_code=404, detail="GPA calculation not found or unauthorized")
    if not _is_gpa(calculation):
        raise HTTPException(status_code=404, detail="Not a valid GPA calculation")
    try:
        db.query(Category).filter(Category.calculation_id == calculation_id).delete(synchronize_session=False)
        db.delete(calculation)
        db.commit()
    except Exception:
        db.rollback()
        log.exception("failed to delete GPA %s", calculation_id)
        raise HTTPException(status_code=500, detail="Failed to delete GPA calculation")

    return JSONResponse({"message": "GPA calculation deleted successfully"})

@router.get("/saved")
def get_saved_calculations(
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    timezone_str = get_user_timezone(db, user_id)
    calculations = db.query(SavedCalculation).filter(SavedCalculation.user_id == user_id).all()
    return [
        {
            "id": calc.id,
            "name": calc.name,
            "created_at": format_datetime_for_response(calc.created_at, timezone_str),
            "results": calc.results,
            "categories": _categories_payload(calc),
        }
        for calc in calculations if not _is_gpa(calc)
    ]

@router.get("/dashboard/stats")
def get_dashboard_stats(
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    timezone_str = get_user_timezone(db, user_id)
    all_calculations = db.query(SavedCalculation).filter(
        SavedCalculation.user_id == user_id
    ).order_by(desc(SavedCalculation.created_at)).all()
    calculations = [calc for calc in all_calculations if not _is_gpa(calc)]

    if not calculations:
        return {
            "latest_grade": None,
            "average_grade": None,
            "total_assignments": 0,
            "grade_history": [],
            "category_averages": {}
        }

    total_grades = 0
    total_assignments = 0
    grade_history = []
    category_averages = {}
    category_counts = {}

    for calc in calculations:
        grade = _overall(calc)
        grade_history.append({
            "date": format_datetime_for_response(calc.created_at, timezone_str),
            "grade": grade
        })
        try:
            total_grades += float(grade or 0)
        except (TypeError, ValueError):
            pass

        for category in calc.categories:
            total_assignments += len(category.assignments or [])
            if category.name not in category_averages:
                category_averages[category.name] = 0
                category_counts[category.name] = 0
            category_grade = _category_grade(category.assignments)
            if category_grade is not None:
                category_averages[category.name] += category_grade
                category_counts[category.name] += 1

    average_grade = total_grades / len(calculations) if calculations else 0
    for category in category_averages:
        if category_counts[category] > 0:
            category_averages[category] /= category_counts[category]

    return {
        "latest_grade": _overall(calculations[0]),
        "average_grade": average_grade,
        "total_assignments": total_assignments,
        "grade_history": grade_history,
        "category_averages": category_averages
    }

@router.get("/dashboard/recent")
def get_recent_calculations(
    limit: int = Query(3, ge=1, le=100),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    timezone_str = get_user_timezone(db, user_id)
    all_calcs = db.query(SavedCalculation).filter(
        SavedCalculation.user_id == user_id
    ).order_by(desc(SavedCalculation.created_at)).all()
    regular_calcs = [calc for calc in all_calcs if not _is_gpa(calc)][:limit]
    return [
        {
            "id": calc.id,
            "name": calc.name,
            "created_at": format_datetime_for_response(calc.created_at, timezone_str),
            "results": calc.results,
            "categories": _categories_payload(calc),
        }
        for calc in regular_calcs
    ]

@router.get("/dashboard/trends")
def get_grade_trends(
    days: int = Query(30, ge=1, le=3650),
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    timezone_str = get_user_timezone(db, user_id)
    end_date = datetime.utcnow()
    start_date = end_date - timedelta(days=days)
    all_calculations = db.query(SavedCalculation).filter(
        SavedCalculation.user_id == user_id,
        SavedCalculation.created_at >= start_date,
        SavedCalculation.created_at <= end_date
    ).order_by(SavedCalculation.created_at).all()
    calculations = [calc for calc in all_calculations if not _is_gpa(calc)]

    grade_trends = []
    category_trends = {}
    for calc in calculations:
        date = format_datetime_for_response(calc.created_at, timezone_str)
        grade_trends.append({"date": date, "grade": _overall(calc)})
        for category in calc.categories:
            grade = _category_grade(category.assignments)
            category_trends.setdefault(category.name, []).append(
                {"date": date, "grade": grade if grade is not None else 0}
            )

    return {
        "overall_trend": grade_trends,
        "category_trends": category_trends
    }

@router.get("/{calculation_id}")
def get_calculation(
    calculation_id: int,
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    calculation = _own_calculation(db, calculation_id, user_id)
    if not calculation:
        raise HTTPException(status_code=404, detail="Calculation not found or unauthorized")
    return {
        "id": calculation.id,
        "name": calculation.name,
        "created_at": format_datetime_for_response(calculation.created_at, get_user_timezone(db, user_id)),
        "raw_data": calculation.raw_data,
        "results": calculation.results,
        "categories": _categories_payload(calculation),
    }

@router.delete("/{calculation_id}")
def delete_calculation(
    calculation_id: int,
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    calculation = _own_calculation(db, calculation_id, user_id)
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
    calculation = _own_calculation(db, calculation_id, user_id)
    if not calculation:
        raise HTTPException(status_code=404, detail="Calculation not found or unauthorized")

    name = _clean_name(calculation_data.get("name"), calculation.name)
    raw_data = _clean_raw_data(calculation_data.get("raw_data"), calculation.raw_data)
    results = calculation_data.get("results", calculation.results)
    if results is not None and not isinstance(results, dict):
        bad_request("results must be an object")
    categories = _clean_categories(calculation_data.get("categories"))

    try:
        calculation.name = name
        calculation.raw_data = raw_data
        calculation.results = results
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
        "results": calculation.results,
        "categories": _categories_payload(calculation),
    }
