"""
What a saved calculation or GPA may contain, and the small summary kept beside it.

Everything a client sends is rebuilt from known keys with bounded sizes: unknown keys are dropped,
wrong types are a 400. The summary (overall grade, assignment counts, per-category grades) is what
list views and dashboard stats read, so they never load raw_data or every assignment.
"""
import json
import math
from typing import Any

from fastapi import HTTPException

from .. import config

MAX_NAME_LEN = 200
MAX_CATEGORIES = 50
MAX_ASSIGNMENTS_PER_CATEGORY = 500
MAX_MANUAL_GRADES = 200
MAX_COURSES = 100
MAX_SHORT_STR = 100
MAX_MATCH_REASONS = 20
MAX_SAVE_BYTES = 256 * 1024
# biggest magnitude any saved number may have. Far past any real score or point total, and small
# enough that sums and percentages over a whole account can never overflow to inf
MAX_ABS_NUMBER = 10**15


def bad_request(detail: str):
    raise HTTPException(status_code=400, detail=detail)


def clean_str(value: Any, field: str, max_len: int = MAX_SHORT_STR, default: str | None = None) -> str | None:
    if value is None:
        return default
    if not isinstance(value, str):
        bad_request(f"{field} must be a string")
    if len(value) > max_len:
        bad_request(f"{field} is too long ({max_len} characters max)")
    return value


def clean_bool(value: Any, field: str) -> bool | None:
    if value is None:
        return None
    if not isinstance(value, bool):
        bad_request(f"{field} must be true or false")
    return value


def clean_number(value: Any, field: str = "value", default: Any = 0) -> Any:
    """Numbers stay numbers, short numeric strings are allowed (the frontend sends some), nothing else."""
    if value is None:
        return default
    if isinstance(value, bool):
        bad_request(f"{field} must be a number")
    if isinstance(value, (int, float)):
        if isinstance(value, float) and not math.isfinite(value):
            bad_request(f"{field} must be a finite number")
        if abs(value) > MAX_ABS_NUMBER:
            bad_request(f"{field} must be a smaller number")
        return value
    if isinstance(value, str) and len(value) <= 32:
        if value.strip() == "":
            return value
        try:
            n = float(value)
        except ValueError:
            n = None
        if n is not None and math.isfinite(n) and abs(n) <= MAX_ABS_NUMBER:
            return value
    bad_request(f"{field} must be a number")


def clean_scalar(value: Any, field: str, max_len: int = 64) -> Any:
    """A short string or a finite number (letter grades and typed-in values come as either)."""
    if value is None or isinstance(value, str):
        return clean_str(value, field, max_len)
    return clean_number(value, field)


def clean_list(value: Any, field: str, max_items: int) -> list:
    if value is None:
        return []
    if not isinstance(value, list):
        bad_request(f"{field} must be a list")
    if len(value) > max_items:
        bad_request(f"too many {field} ({max_items} max)")
    if not all(isinstance(item, dict) for item in value):
        bad_request(f"each of {field} must be an object")
    return value


def _put(out: dict, key: str, value: Any):
    if value is not None:
        out[key] = value


def clean_assignment(a: dict) -> dict:
    out: dict = {}
    _put(out, "name", clean_str(a.get("name"), "assignment name", 300, default=""))
    _put(out, "score", clean_number(a.get("score"), "score"))
    _put(out, "total_points", clean_number(a.get("total_points"), "total_points"))
    _put(out, "status", clean_str(a.get("status"), "status", 32))
    _put(out, "assignment_type", clean_str(a.get("assignment_type"), "assignment_type", 32))
    _put(out, "date_graded", clean_str(a.get("date_graded"), "date_graded", 64))
    _put(out, "suggested_category", clean_str(a.get("suggested_category"), "suggested_category", MAX_SHORT_STR))
    if a.get("category_confidence") is not None:
        out["category_confidence"] = clean_number(a.get("category_confidence"), "category_confidence")
    reasons = a.get("match_reasons")
    if reasons is not None:
        if not isinstance(reasons, list) or len(reasons) > MAX_MATCH_REASONS:
            bad_request("match_reasons must be a short list")
        out["match_reasons"] = [clean_str(r, "match reason", 200, default="") for r in reasons]
    for key in ("hidden", "hasHypotheticalScore", "isHypothetical"):
        _put(out, key, clean_bool(a.get(key), key))
    for key in ("originalScore", "savedHypotheticalScore"):
        if a.get(key) is not None:
            out[key] = clean_number(a.get(key), key)
    return out


def clean_categories(raw: Any) -> list[dict]:
    cleaned = []
    for cat in clean_list(raw, "categories", MAX_CATEGORIES):
        name = clean_str(cat.get("name"), "category name", MAX_NAME_LEN, default="")
        weight = cat.get("weight", 0)
        if weight is None or weight == "":
            weight = 0
        if isinstance(weight, bool) or not isinstance(weight, (int, float, str)):
            bad_request("category weight must be a number")
        try:
            weight = float(weight)
        except (ValueError, OverflowError):
            bad_request("category weight must be a number")
        if not math.isfinite(weight) or abs(weight) > MAX_ABS_NUMBER:
            bad_request("category weight must be a number")
        assignments = clean_list(cat.get("assignments"), "assignments", MAX_ASSIGNMENTS_PER_CATEGORY)
        cleaned.append({"name": name, "weight": weight, "assignments": [clean_assignment(a) for a in assignments]})
    return cleaned


def clean_manual_grades(raw: Any) -> list[dict]:
    out = []
    for g in clean_list(raw, "manual grades", MAX_MANUAL_GRADES):
        item: dict = {}
        _put(item, "categoryName", clean_str(g.get("categoryName"), "categoryName", MAX_NAME_LEN))
        _put(item, "value", clean_scalar(g.get("value"), "value"))
        _put(item, "grade", clean_scalar(g.get("grade"), "grade"))
        _put(item, "isLetter", clean_bool(g.get("isLetter"), "isLetter"))
        out.append(item)
    return out


def clean_courses(raw: Any, field: str) -> list[dict]:
    out = []
    for c in clean_list(raw, field, MAX_COURSES):
        item: dict = {}
        _put(item, "id", clean_scalar(c.get("id"), "course id"))
        _put(item, "title", clean_str(c.get("title"), "course title", MAX_NAME_LEN))
        _put(item, "grade", clean_scalar(c.get("grade"), "course grade", 16))
        _put(item, "credits", clean_scalar(c.get("credits"), "credits", 16))
        _put(item, "isForMajor", clean_bool(c.get("isForMajor"), "isForMajor"))
        _put(item, "isHidden", clean_bool(c.get("isHidden"), "isHidden"))
        out.append(item)
    return out


def clean_results(raw: Any) -> dict:
    """Results a client sends on update. calculation_type isn't accepted, so a grade calc can't turn into a GPA."""
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        bad_request("results must be an object")
    out: dict = {}
    for key in ("overall_grade", "total_points_earned", "total_points_possible"):
        out[key] = clean_number(raw.get(key), key)
    if raw.get("what_if_grade") is not None:
        out["what_if_grade"] = clean_number(raw.get("what_if_grade"), "what_if_grade")
    _put(out, "has_letter_grades", clean_bool(raw.get("has_letter_grades"), "has_letter_grades"))
    out["calculation_mode"] = clean_str(raw.get("calculation_mode"), "calculation_mode", 32, default="blackboard")
    out["manual_grades"] = clean_manual_grades(raw.get("manual_grades"))
    return out


def check_total_size(data: Any):
    """A single save, everything included, stays under MAX_SAVE_BYTES."""
    try:
        size = len(json.dumps(data, separators=(",", ":"), allow_nan=False))
    except (TypeError, ValueError, RecursionError):
        bad_request("couldn't read that calculation")
    if size > MAX_SAVE_BYTES:
        raise HTTPException(status_code=413, detail="That calculation is too large to save")


def clean_raw_data(value: Any, default: str) -> str:
    value = clean_str(value, "raw_data", config.MAX_RAW_TEXT_CHARS, default=default)
    return value or ""


# summaries

def finite(value: Any) -> float | None:
    """A finite float from a stored value, or None (old rows can hold anything, \"nan\" included)."""
    if isinstance(value, bool):
        return None
    try:
        n = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return n if math.isfinite(n) else None



def category_grade(assignments) -> float | None:
    earned = possible = 0.0
    for a in assignments or []:
        if not isinstance(a, dict):
            continue
        s, t = finite(a.get("score", 0) or 0), finite(a.get("total_points", 0) or 0)
        if s is None or t is None:
            continue
        earned += s
        possible += t
    if not (possible > 0 and math.isfinite(earned) and math.isfinite(possible)):
        return None
    grade = earned / possible * 100
    return grade if math.isfinite(grade) else None


def build_summary(results: dict | None, categories: list[dict]) -> dict:
    """Small, bounded view of a grade calculation for lists and stats."""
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
    cats = []
    total = 0
    for cat in categories or []:
        assignments = cat.get("assignments") or []
        real = sum(1 for a in assignments if isinstance(a, dict) and not a.get("isHypothetical"))
        total += real
        cats.append({
            "name": str(cat.get("name") or "")[:MAX_NAME_LEN],
            "grade": category_grade(assignments),
            "assignment_count": real,
        })
    return {"results": light, "assignment_count": total, "categories": cats}


# reading stored rows back. Old rows can hold anything (strings, "nan", 1e309, wrong types),
# so every reader is defensive and nothing here ever raises

def json_safe(value: Any, depth: int = 0) -> Any:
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


def summary_of(calc) -> dict:
    """A calculation's summary, rebuilt from its results for rows written before summaries existed."""
    return calc.summary if isinstance(calc.summary, dict) else build_summary(calc.results, [])


def summary_results(s: dict) -> dict:
    r = s.get("results")
    return r if isinstance(r, dict) else {}


def summary_grade(s: dict) -> float | None:
    """The overall grade as a finite float, or None."""
    return finite(summary_results(s).get("overall_grade", 0) or 0)


def shown_grade(s: dict) -> Any:
    """overall_grade as the client sent it when that is a finite number or numeric string, else 0."""
    v = summary_results(s).get("overall_grade", 0)
    return v if finite(v) is not None else 0


def summary_categories(s: dict) -> list[dict]:
    c = s.get("categories")
    return [x for x in c if isinstance(x, dict)] if isinstance(c, list) else []


def summary_category_grade(cat: dict) -> float | None:
    return finite(cat.get("grade")) if cat.get("grade") is not None else None


def summary_count(s: dict) -> int:
    n = s.get("assignment_count", 0)
    return n if isinstance(n, int) and not isinstance(n, bool) and 0 <= n <= 10**6 else 0
