"""
The main component of GradeFlow, controls the parsing of raw Blackboard data and the categorization of assignments.
Attempts to use category_matcher first, using rule based regex patterns.
If that fails, uses OpenAI to categorize.
"""

import asyncio
import logging
import math
import time
from typing import List, Optional

from starlette.concurrency import run_in_threadpool
from ..models.grade_models import Assignment
from .category_matcher import CategoryMatcher
from .shared_services import openai_categorizer
import re

log = logging.getLogger("gradeflow.parser")

# Input caps. Lines longer than this can't be an assignment row, and dropping them keeps the
# regex scan linear. The assignment cap bounds work (and OpenAI batches) per request.
MAX_LINE_CHARS = 500
MAX_ASSIGNMENTS = 1000
MAX_OPENAI_BATCHES = 20
OPENAI_DEADLINE_SECONDS = 30
# CPU-bound parses allowed at once. The API is one process, so more would just queue on the GIL;
# past this a request gets a 503 right away instead of piling up behind the others.
MAX_CONCURRENT_PARSES = 2
_parse_slots = asyncio.Semaphore(MAX_CONCURRENT_PARSES)


class ParserBusy(Exception):
    """Every parse slot is taken."""


async def parse_blackboard_grades(raw_text: str, available_categories: Optional[List[str]] = None) -> list[Assignment]:
    # the regex scan and rule matching run in a worker thread so they never stall the event
    # loop (every other request), and only a couple at a time
    if _parse_slots.locked():
        raise ParserBusy()
    async with _parse_slots:
        assignments, pending_assignments, category_matcher = await run_in_threadpool(
            _parse_and_match, raw_text, available_categories
        )
    return await _categorize_pending(assignments, pending_assignments, category_matcher, available_categories)


def _parse_and_match(raw_text: str, available_categories: Optional[List[str]]):
    assignments = []
    
    # Initialize categorizers
    category_matcher = CategoryMatcher(available_categories=available_categories)
    
    # Clean up the text - normalize newlines and remove extra spaces
    clean_text = '\n'.join(
        line.strip() for line in raw_text.splitlines() if line.strip() and len(line.strip()) <= MAX_LINE_CHARS
    )
    
    # Create pattern to match assignment blocks
    # Create pattern to match assignment blocks with all possible variations
    pattern = re.compile(
        # Name can contain any characters. Anchored to a line start (MULTILINE), so the
        # scan only tries line starts instead of every character, which kept it quadratic
        r'^(?P<name>[^\n]+)\n'
        # Optional due date line
        r'(?:Due:[^\n]+\n)?'
        # Optional assignment type - make it optional and capture it if present
        r'(?:(?P<type>Assignment|Discussion|Test|Blog|Quiz|Exam)\n)?'
        # Optional date line with flexible format
        r'(?:[A-Za-z]+ \d{1,2}, \d{4}(?:[^\n]*(?:AM|PM))?\n)?'
        # Status line
        r'(?P<status>Graded|Upcoming)\n'
        # Score line - handle optional spaces and dashes
        r'(?P<score>\s*-|\s*[0-9.]+)\n'
        # Total points
        r'/(?P<total>[0-9.]+)',
        re.MULTILINE
    )
    
    # First pass: Parse all assignments and attempt rule-based categorization
    pending_assignments = []
    for match in pattern.finditer(clean_text):
        if len(assignments) + len(pending_assignments) >= MAX_ASSIGNMENTS:
            break
        name = match.group('name').strip()
        
        # Remove prefixes like '-Needs Grading', '-In Progress' etc.
        name = re.sub(r'^-\\s*(Needs Grading|In Progress|Submitted|Graded)\\s*', '', name, flags=re.IGNORECASE).strip()
        
        # Skip if it's just metadata
        if name in ['Test', 'Assignment', 'Graded', 'Upcoming']:
            continue
            
        status = 'GRADED' if match.group('status') == 'Graded' else 'UPCOMING' # I'm like 99 % sure that there's only graded/upcoming, should be fine
        
        # Handle score
        score = 0.0
        if match.group('score') != '-':
            try:
                score = float(match.group('score'))
            except ValueError:
                continue
        
        # Handle total points
        try:
            total_points = float(match.group('total'))
        except ValueError:
            continue
        # 400-digit numbers parse as inf, which can't go out as JSON
        if not (math.isfinite(score) and math.isfinite(total_points)):
            continue
        
        # Check if it's a test type
        # (only looks inside the match, the old version re-split all the text before it every time)
        lines_before_status = match.string[match.start():match.start('status')].split('\n')
        assignment_type = None
        if len(lines_before_status) >= 2 and 'Test' in lines_before_status[-2]:
            assignment_type = 'Test'
        
        # Try rule-based categorization first
        category_match = category_matcher.match_category(name, assignment_type)
        
        # Create assignment object
        assignment = Assignment(
            name=name,
            assignment_type=assignment_type,
            date_graded=None,
            status=status,
            score=score,
            total_points=total_points,
            suggested_category=None,
            category_confidence=0.0,
            match_reasons=category_match.match_reasons
        )
        
        # If rule-based categorization is confident enough (>= 0.5), use it
        if category_match.confidence >= 0.5:
            assignment.suggested_category = category_match.category
            assignment.category_confidence = category_match.confidence
            assignment.match_reasons = category_match.match_reasons
            assignments.append(assignment)
            
        # If not confident enough, add to pending for OpenAI
        elif available_categories:
            pending_assignments.append((assignment, (name, assignment_type)))
        else:
            # If no OpenAI fallback available, use rule-based anyway but with low confidence
            assignment.suggested_category = category_match.category
            assignment.category_confidence = category_match.confidence
            assignment.match_reasons = category_match.match_reasons
            assignments.append(assignment)

    return assignments, pending_assignments, category_matcher


async def _categorize_pending(assignments, pending_assignments, category_matcher, available_categories):
    # Process pending assignments with OpenAI in batches
    if pending_assignments:
        batch_size = 5
        started = time.monotonic()
        for batch_no, i in enumerate(range(0, len(pending_assignments), batch_size)):
            if batch_no >= MAX_OPENAI_BATCHES or time.monotonic() - started > OPENAI_DEADLINE_SECONDS:
                # past the cap, the rest keep their rule-based guess
                for assignment, _ in pending_assignments[i:]:
                    category_match = category_matcher.match_category(assignment.name, assignment.assignment_type)
                    assignment.suggested_category = category_match.category
                    assignment.category_confidence = category_match.confidence
                    assignment.match_reasons = category_match.match_reasons
                    assignments.append(assignment)
                break
            batch = pending_assignments[i:i + batch_size]
            batch_inputs = [info for _, info in batch]
            try:
                # Use the shared instance for caching benefits
                results = await openai_categorizer.suggest_categories_batch(
                    batch_inputs, 
                    available_categories
                )
                
                # Update assignments with OpenAI results
                for (assignment, _), (category, confidence, reasons) in zip(batch, results):
                    # Only use OpenAI's suggestion if it's confident (>= 0.7)
                    if category and confidence >= 0.7:
                        assignment.suggested_category = category
                        assignment.category_confidence = confidence
                        assignment.match_reasons = ["openai:" + reason for reason in reasons]
                    else:
                        # If OpenAI isn't confident, revert to rule-based
                        category_match = category_matcher.match_category(
                            assignment.name, 
                            assignment.assignment_type
                        )
                        if category_match.confidence > 0:
                            assignment.suggested_category = category_match.category
                            assignment.category_confidence = category_match.confidence
                            assignment.match_reasons = ["openai_fallback:" + reason for reason in category_match.match_reasons]
                        else:
                            # If rule-based also has zero confidence, don't suggest
                            assignment.suggested_category = None
                            assignment.category_confidence = 0.0
                            assignment.match_reasons = ["low_confidence:both_methods_uncertain"]
                    
                    assignments.append(assignment)
                    
            except Exception as e:
                log.warning("OpenAI categorization failed: %s", type(e).__name__)
                # Fall back to rule-based results
                for assignment, _ in batch:
                    category_match = category_matcher.match_category(
                        assignment.name, 
                        assignment.assignment_type
                    )
                    assignment.suggested_category = category_match.category
                    assignment.category_confidence = category_match.confidence
                    assignment.match_reasons = ["fallback:" + reason for reason in category_match.match_reasons]
                    assignments.append(assignment)

    return assignments