"""
Rule-based categorizing: scores an assignment name against each known category's patterns.

The scoring is hand-tuned; the numbers, the pattern order and even the duplicate keywords below
all feed into the confidences people see, so change them on purpose only.
"""
import re
from dataclasses import dataclass, field


@dataclass
class CategoryMatch:
    category: str
    confidence: float  # 0-1
    match_reasons: list[str]


@dataclass
class CategoryPattern:
    prefixes: list[str]
    keywords: list[str]
    assignment_types: list[str]
    compound_patterns: list[str] | None = None
    negative_patterns: list[str] | None = None
    minimum_confidence: float = 0.3
    # compound categories ("Lab/Lecture") also score on how many of their component words show up
    is_compound_category: bool = False
    compound_components: list[str] | None = None
    _compound_res: list = field(init=False, repr=False)
    _negative_res: list = field(init=False, repr=False)

    def __post_init__(self):
        self._compound_res = [re.compile(p) for p in self.compound_patterns or []]
        self._negative_res = [re.compile(p) for p in self.negative_patterns or []]


# the ten-odd most common categories
CATEGORY_PATTERNS: dict[str, CategoryPattern] = {
    "Lab Quizzes": CategoryPattern(
        prefixes=["lab", "laboratory"],
        keywords=["quiz", "test", "assessment", "lab", "laboratory"],
        assignment_types=["Quiz", "Lab Quiz", "Assessment"],
        compound_patterns=[
            r'(?i)lab(?:oratory)?[\s/+-]*quiz(?:zes)?',
            r'(?i)quiz(?:zes)?[\s/+-]*lab(?:oratory)?',
            r'(?i)lab\s*\d+\s*quiz',
            r'(?i)quiz\s*\d+\s*lab'
        ],
        negative_patterns=[
            r'(?i)pre[\s-]*lab',
            r'(?i)post[\s-]*lab',
            r'(?i)lecture'
        ],
        is_compound_category=True,
        compound_components=["lab", "quiz"]
    ),

    "Labs": CategoryPattern(
        prefixes=["lab", "laboratory", "practical", "experiment"],
        keywords=["lab", "laboratory", "experiment", "practical", "procedure"],
        assignment_types=["Lab", "Laboratory", "Experiment", "Practical"],
        compound_patterns=[
            r'(?i)lab\s*\d+',
            r'(?i)laboratory\s*\d+',
            r'(?i)experiment\s*\d+',
            r'(?i)^lab\s+[0-9]+$',
            r'(?i)[\s_-]lab[\s_-]report',
            r'(?i)practical\s*\d+'
        ],
        negative_patterns=[
            r'(?i)lab[\s_-]*quiz',
            r'(?i)pre[\s_-]*lab',
            r'(?i)post[\s_-]*lab'
        ]
    ),

    "Exams": CategoryPattern(
        prefixes=["final", "exam"],
        keywords=["final", "exam", "final exam"],
        assignment_types=["Final Exam", "Exam", "Final"],
        compound_patterns=[
            r'(?i)final\s*exam',
            r'(?i)exam\s*final',
            r'(?i)^final$'
        ],
        negative_patterns=[
            r'(?i)midterm',
            r'(?i)practice',
            r'(?i)sample'
        ],
        minimum_confidence=0.4
    ),

    "Presentations": CategoryPattern(
        prefixes=["presentation", "pres", "talk", "speech"],
        keywords=["presentation", "oral", "speech", "talk", "demo", "demonstration"],
        assignment_types=["Presentation", "Speech", "Oral", "Talk"],
        compound_patterns=[
            r'(?i)presentation\s*\d*',
            r'(?i)oral\s*presentation',
            r'(?i)group\s*presentation',
            r'(?i)[\s_-]presentation',
            r'(?i)speech\s*\d+'
        ]
    ),

    "Discussion/Recitation": CategoryPattern(
        prefixes=["discussion", "recitation", "disc", "section"],
        keywords=["discussion", "recitation", "section", "seminar", "forum"],
        assignment_types=["Discussion", "Recitation", "Section"],
        compound_patterns=[
            r'(?i)discussion\s*\d+',
            r'(?i)disc\s*\d+',
            r'(?i)recitation\s*\d+',
            r'(?i)section\s*\d+',
            r'(?i)[\s_-]discussion',
            r'(?i)discussion[\s_-]board',
            r'(?i)discussion[\s_-]post'
        ],
        is_compound_category=True,
        compound_components=["discussion", "recitation"]
    ),

    "Final Project/Capstone": CategoryPattern(
        prefixes=["final", "capstone", "culminating"],
        keywords=["final", "project", "capstone", "culminating", "thesis"],
        assignment_types=["Final Project", "Capstone", "Project"],
        compound_patterns=[
            r'(?i)final\s*project',
            r'(?i)capstone\s*project',
            r'(?i)culminating\s*project',
            r'(?i)senior\s*project',
            r'(?i)thesis\s*project'
        ],
        negative_patterns=[
            r'(?i)midterm',
            r'(?i)practice',
            r'(?i)sample'
        ],
        is_compound_category=True,
        compound_components=["final", "project"]
    ),

    "Group Work/Collaborative Assignments": CategoryPattern(
        prefixes=["group", "team", "collaborative", "peer"],
        keywords=["group", "team", "collaborative", "peer", "cooperation"],
        assignment_types=["Group", "Team", "Collaborative"],
        compound_patterns=[
            r'(?i)group\s*(?:assignment|project|work)',
            r'(?i)team\s*(?:assignment|project|work)',
            r'(?i)collaborative\s*(?:assignment|project|work)',
            r'(?i)peer\s*(?:assignment|project|work)'
        ],
        is_compound_category=True,
        compound_components=["group", "collaborative"]
    ),

    "Lecture/Lab Participation": CategoryPattern(
        prefixes=["lecture", "lab", "class"],
        keywords=[
            "participation",
            "attendance",
            "engagement",
            "lecture",
            "laboratory",
            "lab"
        ],
        assignment_types=["Participation", "Attendance"],
        compound_patterns=[
            r'(?i)(?:lecture|lab|class)[\s/+-]*participation',
            r'(?i)participation[\s/+-]*(?:lecture|lab|class)',
            r'(?i)lecture[\s/+-]*lab[\s/+-]*participation',
            r'(?i)lab[\s/+-]*lecture[\s/+-]*participation'
        ],
        is_compound_category=True,
        compound_components=["lecture", "lab", "participation"]
    ),

    "Homework": CategoryPattern(
        prefixes=["hw", "homework", "h", "assignment", "asgmt"],
        keywords=["homework", "assignment", "milestone", "required", "work"],
        assignment_types=["Assignment", "Homework"],
        compound_patterns=[
            r'(?i)homework\s*\d+',
            r'(?i)hw\s*\d+',
            r'(?i)^hw\d+',
            r'(?i)hw[0-9.]+[._](?:required|milestone|m\d+)',
            r'(?i)^h[0-9.]+',
            r'(?i)homework[0-9]+',
            r'(?i)^homework\s+[0-9]+$'
        ],
        negative_patterns=[
            r'(?i)lab',
            r'(?i)project',
            r'(?i)exam',
            r'(?i)final',
            r'(?i)quiz',
            r'(?i)test',
            r'(?i)extra',
            r'(?i)bonus'
        ]
    ),

    "Quizzes": CategoryPattern(
        prefixes=["quiz", "qz", "q"],
        keywords=["quiz", "quizzes", "assessment"],
        assignment_types=["Quiz", "Assessment"],
        compound_patterns=[
            r'(?i)quiz\s*\d+',
            r'(?i)quiz\d+',
            r'(?i)^q\d+',
            r'(?i)^quiz\s+[0-9]+$',
            r'(?i)^q[0-9]+$'
        ],
        negative_patterns=[
            r'(?i)lab\s*quiz',
            r'(?i)quiz\s*retake',
            r'(?i)practice[\s-]*quiz',
            r'(?i)sample[\s-]*quiz',
            r'(?i)final'
        ]
    ),

    "Tests": CategoryPattern(
        prefixes=["test", "t", "midterm"],
        keywords=["test", "exam", "midterm"],
        assignment_types=["Test", "Exam"],
        compound_patterns=[
            r'(?i)test\s*\d+',
            r'(?i)^t\d+',
            r'(?i)midterm\s*\d*',
            r'(?i)exam\s*\d+'
        ],
        negative_patterns=[
            r'(?i)final',
            r'(?i)quiz',
            r'(?i)practice',
            r'(?i)sample'
        ],
        minimum_confidence=0.4
    ),

    "Participation": CategoryPattern(
        prefixes=["participation", "attend", "engage", "inclass", "in-class"],
        keywords=[
            "participation",
            "attendance",
            "engagement",
            "class participation",
            "ed_participation",
            "guest lecture",
            "lecture",
            "exercise",
            "in-class",
            "inclass"
        ],
        assignment_types=["Participation", "Attendance", "Exercise"],
        compound_patterns=[
            r'(?i)class\s*participation',
            r'(?i)lecture[_-]participation',
            r'(?i)guest[_-]lecture',
            r'(?i)in-?class[_-]exercise[_-]?\d*',
            r'(?i)inclass[_-]exercise[_-]?\d*',
            r'(?i)attendance\s*\d+'
        ]
    ),

    "Project": CategoryPattern(
        prefixes=["project", "p", "proj"],
        keywords=["project", "p", "proj"],
        assignment_types=["Project"],
        compound_patterns=[
            r'(?i)project\s*\d+',
            r'(?i)proj\s*\d+',
            r'(?i)p\s*\d+',
            r'(?i)^p\d+',
            r'(?i)project[0-9]+',
            r'(?i)^project\s+[0-9]+$'
        ],
        negative_patterns=[
            r'(?i)lab',
            r'(?i)quiz',
            r'(?i)test',
            r'(?i)final',
            r'(?i)extra',
            r'(?i)bonus'
        ]
    ),

    "Papers": CategoryPattern(
        prefixes=["paper", "p", "paper"],
        keywords=["paper", "p", "paper"],
        assignment_types=["Paper"],
        compound_patterns=[
            r'(?i)paper\s*\d+',
            r'(?i)p\s*\d+',
            r'(?i)^p\d+',
            r'(?i)paper[0-9]+',
            r'(?i)^paper\s+[0-9]+$'
        ],
        negative_patterns=[
            r'(?i)lab',
            r'(?i)quiz',
            r'(?i)test',
            r'(?i)final',
        ]
    )
}

SEPARATORS = re.compile(r'[-_\s]+')
COMPOUND_SEPARATORS = re.compile(r'[/&+-]|\s+and\s+|\s+or\s+')
DATE = re.compile(r'\b\d{1,2}/\d{1,2}\b')
WEEK = re.compile(r'(?i)week\s*\d+')
CONTEXT_WORDS = {
    'group': 0.2,
    'team': 0.2,
    'individual': -0.1,
    'optional': -0.2,
    'practice': -0.3,
    'sample': -0.3,
}
# assignments that are always left uncategorized
SKIP_PATTERNS = [(re.compile(p), reason) for p, reason in [
    (r'(?i)extra\s*credit', "extra credit assignment"),
    (r'(?i)bonus', "bonus assignment"),
    (r'(?i)retake', "retake/makeup assignment"),
    (r'(?i)make[-\s]*up', "retake/makeup assignment"),
    (r'(?i)_ec(\s|$|_)', "extra credit assignment"),
    (r'(?i)[\s_-]bonus(\s|$)', "bonus assignment"),
    (r'(?i)[\s_-]extra(\s|$)', "extra credit assignment"),
    (r'(?i)_required$', "extra credit companion assignment"),
    (r'(?i)_make_?up(\s|$)', "makeup assignment"),
    (r'(?i)redo', "redo assignment"),
    (r'(?i)resubmission', "resubmitted assignment"),
    (r'(?i)_optional(\s|$)', "optional assignment"),
]]
VARIANT_WORDS = {'regrade', 'revised', 'update', 'correction'}


def normalize_text(text: str) -> str:
    return SEPARATORS.sub(' ', text.lower().strip())


def context_score(text: str, normalized: str) -> float:
    """Category-independent nudge from words like 'practice' or a date/week in the name."""
    score = 0.0
    for word, adjustment in CONTEXT_WORDS.items():
        if word in normalized:
            score += adjustment
    if DATE.search(text) or WEEK.search(text):
        score += 0.1
    return score


def compound_score(normalized: str, pattern: CategoryPattern) -> tuple[float, list[str]]:
    if not pattern.is_compound_category or not pattern.compound_components:
        return 0.0, []
    parts = COMPOUND_SEPARATORS.split(normalized)
    found = [c for c in pattern.compound_components if any(c in part for part in parts)]
    if not found:
        return 0.0, []
    confidence = (len(found) / len(pattern.compound_components)) * 0.8
    return confidence, [f"compound_component_match:{c}" for c in found]


def pattern_confidence(normalized: str, context: float, pattern: CategoryPattern,
                       assignment_type: str | None) -> tuple[float, list[str]]:
    confidence = 0.0
    reasons: list[str] = []

    if pattern.is_compound_category:
        confidence, reasons = compound_score(normalized, pattern)
        if confidence > 0.6:
            confidence += 0.2

    if assignment_type and assignment_type in pattern.assignment_types:
        confidence += 0.4
        reasons.append(f"assignment_type_match:{assignment_type}")

    for p in pattern._compound_res:
        if p.search(normalized):
            confidence = max(confidence + 0.5, 0.8)
            reasons.append(f"compound_pattern_match:{p.pattern}")
            break

    words = normalized.split()
    for prefix in pattern.prefixes:
        if any(word.startswith(prefix) for word in words):
            confidence += 0.3
            reasons.append(f"prefix_match:{prefix}")
            break

    keyword_matches = 0
    for keyword in pattern.keywords:
        if keyword in normalized:
            keyword_matches += 1
            reasons.append(f"keyword_match:{keyword}")
    confidence += min(keyword_matches * 0.2, 0.4)

    for p in pattern._negative_res:
        if p.search(normalized):
            confidence = max(0, confidence - 0.4)
            reasons.append(f"negative_pattern_match:{p.pattern}")

    confidence += context
    confidence = max(0.0, min(1.0, confidence))
    if confidence < pattern.minimum_confidence:
        return 0.0, []
    return confidence, reasons


class CategoryMatcher:
    def __init__(self, available_categories: list[str] | None = None):
        wanted = {c.lower() for c in available_categories} if available_categories else None
        self.patterns = [
            (name, pattern) for name, pattern in CATEGORY_PATTERNS.items()
            if wanted is None or name.lower() in wanted
        ]

    def match_category(self, assignment_name: str, assignment_type: str | None = None) -> CategoryMatch:
        """The best-scoring category for one assignment (Uncategorized at 0 when nothing fits)."""
        normalized = normalize_text(assignment_name)
        for p, reason in SKIP_PATTERNS:
            if p.search(normalized):
                return CategoryMatch("Uncategorized", 0.0, [f"skipped_categorization:{reason}"])
        if any(word in VARIANT_WORDS for word in normalized.split()):
            return CategoryMatch("Uncategorized", 0.0, ["skipped_categorization:assignment_variant"])

        context = context_score(assignment_name, normalized)
        best = CategoryMatch("Uncategorized", 0.0, [])
        for category, pattern in self.patterns:
            confidence, reasons = pattern_confidence(normalized, context, pattern, assignment_type)
            if confidence > best.confidence:
                best = CategoryMatch(category, confidence, reasons)
        return best
