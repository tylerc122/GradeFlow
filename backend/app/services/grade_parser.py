"""
Turns a pasted Blackboard grades page into assignments, with a suggested category for each.

Rule-based matching (category_matcher) goes first; anything it isn't sure about goes to OpenAI
when the caller is allowed to use it, and falls back to the rule-based guess otherwise.
"""
import asyncio
import logging
import math
import re
import time

from starlette.concurrency import run_in_threadpool

from ..models.grade_models import Assignment
from .category_matcher import CategoryMatch, CategoryMatcher
from .openai_integration import openai_categorizer

log = logging.getLogger("gradeflow.parser")

# Input caps. Lines longer than this can't be an assignment row, and dropping them keeps the
# regex scan linear. The assignment cap bounds work (and OpenAI batches) per request.
MAX_LINE_CHARS = 500
MAX_ASSIGNMENTS = 1000
OPENAI_DEADLINE_SECONDS = 20
RULE_CONFIDENT = 0.5   # rule-based matches at or over this skip OpenAI
OPENAI_CONFIDENT = 0.7  # OpenAI answers under this fall back to the rule-based guess
# CPU-bound parses allowed at once. The API is one process, so more would just queue on the GIL;
# past this a request gets a 503 right away instead of piling up behind the others.
MAX_CONCURRENT_PARSES = 2
_parse_slots = asyncio.Semaphore(MAX_CONCURRENT_PARSES)

# One assignment block. Anchored to line starts (MULTILINE), so the scan only tries line starts
# instead of every character, which kept it quadratic.
BLOCK = re.compile(
    r'^(?P<name>[^\n]+)\n'
    r'(?:Due:[^\n]+\n)?'
    r'(?:(?P<type>Assignment|Discussion|Test|Blog|Quiz|Exam)\n)?'
    r'(?:[A-Za-z]+ \d{1,2}, \d{4}(?:[^\n]*(?:AM|PM))?\n)?'
    r'(?P<status>Graded|Upcoming)\n'
    r'(?P<score>\s*-|\s*[0-9.]+)\n'
    r'/(?P<total>[0-9.]+)',
    re.MULTILINE,
)
# status prefixes on a name, like '-Needs Grading', '-In Progress'
STATUS_PREFIX = re.compile(r'^-\s*(Needs Grading|In Progress|Submitted|Graded)\s*', re.IGNORECASE)
METADATA_NAMES = {'Test', 'Assignment', 'Graded', 'Upcoming'}


class ParserBusy(Exception):
    """Every parse slot is taken."""


async def parse_blackboard_grades(
    raw_text: str,
    available_categories: list[str] | None = None,
    openai_quota_keys: list[str] | None = None,
) -> list[Assignment]:
    """
    openai_quota_keys: who the OpenAI calls are charged to (the caller's IP /64 and account).
    None means no OpenAI at all, which is what anonymous callers get.
    """
    # the regex scan and rule matching run in a worker thread so they never stall the event
    # loop (every other request), and only a couple at a time
    if _parse_slots.locked():
        raise ParserBusy()
    async with _parse_slots:
        assignments, pending = await run_in_threadpool(_parse_and_match, raw_text, available_categories)
    if pending:
        await _categorize_pending(pending, available_categories, openai_quota_keys)
        assignments.extend(a for a, _ in pending)
    return assignments


def _parse_and_match(raw_text: str, available_categories: list[str] | None):
    """(confident assignments, [(unsure assignment, its rule-based match)]), in paste order each."""
    matcher = CategoryMatcher(available_categories=available_categories)
    lines = (line.strip() for line in raw_text.splitlines())
    clean_text = '\n'.join(line for line in lines if line and len(line) <= MAX_LINE_CHARS)

    assignments: list[Assignment] = []
    pending: list[tuple[Assignment, CategoryMatch]] = []
    for match in BLOCK.finditer(clean_text):
        if len(assignments) + len(pending) >= MAX_ASSIGNMENTS:
            break
        name = STATUS_PREFIX.sub('', match.group('name').strip()).strip()
        if name in METADATA_NAMES:
            continue
        try:
            score = 0.0 if match.group('score') == '-' else float(match.group('score'))
            total_points = float(match.group('total'))
        except ValueError:
            continue
        # 400-digit numbers parse as inf, which can't go out as JSON
        if not (math.isfinite(score) and math.isfinite(total_points)):
            continue

        # 'Test' anywhere in the line right before the status line (only looks inside the match)
        before_status = match.string[match.start():match.start('status')].split('\n')
        assignment_type = 'Test' if len(before_status) >= 2 and 'Test' in before_status[-2] else None

        rule = matcher.match_category(name, assignment_type)
        assignment = Assignment(
            name=name,
            assignment_type=assignment_type,
            status='GRADED' if match.group('status') == 'Graded' else 'UPCOMING',
            score=score,
            total_points=total_points,
            suggested_category=rule.category,
            category_confidence=rule.confidence,
            match_reasons=rule.match_reasons,
        )
        if rule.confidence < RULE_CONFIDENT and available_categories:
            pending.append((assignment, rule))
        else:
            assignments.append(assignment)
    return assignments, pending


async def _categorize_pending(pending, available_categories, openai_quota_keys):
    """Low-confidence assignments: ask OpenAI (signed-in callers only), else keep the rule-based guess."""
    answers = [(None, 0.0, [])] * len(pending)
    if openai_quota_keys and openai_categorizer.client is not None:
        try:
            answers = await openai_categorizer.suggest_categories(
                [(a.name, a.assignment_type) for a, _ in pending],
                available_categories,
                quota_keys=openai_quota_keys,
                deadline=time.monotonic() + OPENAI_DEADLINE_SECONDS,
            )
        except Exception as e:
            log.warning("OpenAI categorization failed: %s", type(e).__name__)

    # one answer per pending assignment, in this request's own order
    for (assignment, rule), (category, confidence, reasons) in zip(pending, answers):
        if category and confidence >= OPENAI_CONFIDENT:
            assignment.suggested_category = category
            assignment.category_confidence = confidence
            assignment.match_reasons = ["openai:" + r for r in reasons]
        elif rule.confidence > 0:
            assignment.suggested_category = rule.category
            assignment.category_confidence = rule.confidence
            assignment.match_reasons = ["openai_fallback:" + r for r in rule.match_reasons]
        else:
            assignment.suggested_category = None
            assignment.category_confidence = 0.0
            assignment.match_reasons = ["low_confidence:both_methods_uncertain"]
