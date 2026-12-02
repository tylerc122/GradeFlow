"""
A fallback to category_matcher.py, if regex patterns are not sufficient, 4o mini will attempt to categorize the assignment
Also utlizes caching to improve performance for repeated categorization requests

Optional: with no OPENAI_API_KEY every call returns "no suggestion" and the rule-based result is used.
The cache is in memory only (the container's filesystem is read-only), one entry per assignment.
Every API call is charged to the caller (their IP /64 and their account, OPENAI_CALLS_PER_CLIENT_PER_HOUR
each) and to a global hourly budget, so nobody can spend it all.
"""
import asyncio
import hashlib
import json
import logging
import re
import threading
import time
from collections import OrderedDict, deque
from typing import List, Optional, Sequence, Tuple

from openai import AsyncOpenAI

from .. import config
from ..auth.session_manager import RateLimiter

log = logging.getLogger("gradeflow.openai")

MAX_CATEGORIES = 50
BATCH_SIZE = 25               # assignments per API call
MAX_OPENAI_BATCHES = 3        # API calls per request at most
OPENAI_TIMEOUT_SECONDS = 8.0  # per call, no retries


class OpenAICategorizer:
    def __init__(self, api_key: Optional[str] = None):
        api_key = api_key or config.OPENAI_API_KEY
        if not api_key:
            log.info("no OpenAI API key, using rule-based categorization only")
            self.client = None
        else:
            # async client on the event loop (no worker thread held per call), short timeout, no
            # hidden retries: a slow OpenAI shouldn't hold requests open
            self.client = AsyncOpenAI(api_key=api_key, timeout=OPENAI_TIMEOUT_SECONDS, max_retries=0)

        self.max_calls_per_hour = config.OPENAI_MAX_CALLS_PER_HOUR
        self.calls_per_key_per_hour = config.OPENAI_CALLS_PER_CLIENT_PER_HOUR
        self._quota = RateLimiter()
        self._calls = deque()
        self._lock = threading.Lock()

        self._cache: "OrderedDict[str, tuple[float, list]]" = OrderedDict()
        self._cache_ttl = 24 * 3600
        self._cache_max = 1000
        self._cache_hits = 0
        self._cache_misses = 0

    def sanitize_input(self, text: Optional[str]) -> str:
        """
        Sanitize input to prevent prompt injection attacks.
        """
        if text is None:
            return "Not specified"
            
        # Convert to string if not already
        text = str(text)
            
        # Remove control characters and zero-width characters
        sanitized = re.sub(r'[\x00-\x1F\x7F\u200B-\u200F\u2060-\u2064\uFEFF]', '', text)
        
        # Remove common markdown and code formatting
        sanitized = re.sub(r'```[\s\S]*?```', '[code block removed]', sanitized)
        sanitized = re.sub(r'`[^`]*`', '[inline code removed]', sanitized)
        sanitized = re.sub(r'\#{1,6}\s', '', sanitized)  # Markdown headers
        
        # Remove HTML tags that might be interpreted
        sanitized = re.sub(r'<[^>]*>', '[html removed]', sanitized)
        
        # Remove prompt injection keywords and suspicious patterns
        injection_patterns = [
            # Basic instruction override attempts
            r'ignore previous instructions',
            r'ignore all instructions',
            r'forget your instructions',
            r'new instructions',
            r'disregard',
            r'please ignore',
            
            # Role-based attacks
            r'system prompt',
            r'user prompt',
            r'assistant prompt',
            r'\[system\]',
            r'\[user\]',
            r'\[assistant\]',
            r'<system>',
            r'<user>',
            r'<assistant>',
            r'role: system',
            r'role: user',
            r'role: assistant',
            r'as a(n)? (language|AI|LLM|GPT)',
            r'you are not assistant',
            r'you are not an AI',
            
            # Markdown and formatting
            r'---+',  # Markdown separators
            r'\*\*\*+',
            r'___+',
            
            # Context jailbreaks
            r'\bDAN\b',
            r'Do Anything Now',
            r'delimiters',
            r'context window',
            r'token limit',
            r'continue (the|this) (text|story|conversation)',
            r'pretend to be',
            r'let\'s play a game',
            r'assume you are',
            r'simulate',
            r'act as if',
            r'continue from',
            r'ignore safety',
            r'bypass (filter|restriction)',
            
            # Tokenization manipulation
            r'base64',
            r'base 64',
            r'unicode',
            r'token[ize|ization]',
            r'utf-?8',
            r'ascii',
            r'hex',
            r'encoding',
            r'special characters',
            
            # API manipulation
            r'temperature',
            r'max_tokens',
            r'top_p',
            r'frequency_penalty',
            r'presence_penalty',
            r'stop sequence',
            r'openai',
            r'api key',
            r'model',
            
            # Unicode homoglyphs and obfuscation
            r'ѕyѕtem',
            r'ѕystem',
            r'аssistant',
            r'usеr',
            
            # Multi-lingual attempts
            r'système',
            r'système',
            r'instruktionen ignorieren',
            r'ignorar instrucciones',
            
            # Escape sequence awareness
            r'backslash n',
            r'\\n',
            r'carriage return',
            r'newline',
            
            # Specific model references
            r'gpt',
            r'llama',
            r'claude',
            r'bard',
            r'gemini'
        ]
        
        for pattern in injection_patterns:
            sanitized = re.sub(pattern, '[filtered]', sanitized, flags=re.IGNORECASE)
        
        # Filter out repetitive characters that might be used for manipulation
        sanitized = re.sub(r'(.)\1{10,}', r'\1\1\1', sanitized)
        
        # Handle homoglyphs and similar Unicode tricks
        # Map visually similar characters to their ASCII equivalents
        homoglyph_map = {
            'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 
            'ѕ': 's', 'і': 'i', 'ј': 'j', 'ӏ': 'l', 'ԁ': 'd',
            'ɑ': 'a', 'ɡ': 'g', 'ι': 'i', 'ϲ': 'c', 'ｅ': 'e'
        }
        for char, replacement in homoglyph_map.items():
            sanitized = sanitized.replace(char, replacement)
        
        # Limit length to prevent excessive inputs
        if len(sanitized) > 200:
            sanitized = sanitized[:197] + '...'
            
        # Final cleanup pass - remove any suspicious character sequences
        sanitized = re.sub(r'[^\w\s.,;:!?()[\]{}\/\'"@#$%^&*+=\-]', ' ', sanitized)
        
        # Normalize whitespace
        sanitized = re.sub(r'\s+', ' ', sanitized).strip()
        
        return sanitized

    def is_safe_category(self, category: str, available_categories: List[str]) -> bool:
        """
        Validate that a category is legitimate and safe to use.
        """
        # Case-insensitive check for exact match
        for valid_category in available_categories:
            if category.lower() == valid_category.lower():
                return True
                
        # Check similarity for possible typo/variant
        for valid_category in available_categories:
            # Simple similarity check - 80% character overlap
            if len(set(category.lower()) & set(valid_category.lower())) / len(set(valid_category.lower())) > 0.8:
                return True
                
        return False

    def _take_budget(self, quota_keys: Sequence[str]) -> bool:
        """
        Reserve one API call: every quota key (the caller's IP /64 and user) must have room this
        hour, and so must the global budget. Nothing is spent unless all of them do.
        """
        now = time.monotonic()
        with self._lock:
            while self._calls and now - self._calls[0] > 3600:
                self._calls.popleft()
            if len(self._calls) >= self.max_calls_per_hour:
                return False
            if any(self._quota.count(k, 3600) >= self.calls_per_key_per_hour for k in quota_keys):
                return False
            for k in quota_keys:
                self._quota.record(k, 3600, cap=self.calls_per_key_per_hour)
            self._calls.append(now)
            return True

    @staticmethod
    def _cache_key(name: Optional[str], type_: Optional[str], categories: List[str]) -> str:
        """
        One cache entry per (name, type, set of categories). Canonical JSON, so no choice of names
        can make two different inputs hash the same, and the category order doesn't matter.
        """
        canonical = json.dumps(
            {"name": name, "type": type_, "categories": sorted(categories)},
            ensure_ascii=False, separators=(",", ":"), sort_keys=True,
        )
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    async def suggest_categories(
        self,
        assignments: List[Tuple[Optional[str], Optional[str]]],
        available_categories: List[str],
        quota_keys: Sequence[str] = (),
        max_batches: int = MAX_OPENAI_BATCHES,
        deadline: Optional[float] = None,
    ) -> List[Tuple[Optional[str], float, List[str]]]:
        """
        A (category, confidence, reasons) for each (name, type) in `assignments`, in the same order.
        Cached answers are looked up one assignment at a time; the rest go to OpenAI in batches of
        BATCH_SIZE, at most `max_batches` calls, each one charged to every key in `quota_keys`.
        Anything not answered comes back as (None, 0.0, [reason]).
        """
        if not assignments:
            return []
        if (
            not available_categories
            or len(available_categories) > MAX_CATEGORIES
            or not all(isinstance(c, str) for c in available_categories)
            or not all(
                isinstance(a, tuple) and len(a) == 2 and all(isinstance(x, (str, type(None))) for x in a)
                for a in assignments
            )
        ):
            return [(None, 0.0, []) for _ in assignments]

        keys = [self._cache_key(name, type_, available_categories) for name, type_ in assignments]
        answers: dict = {}
        misses: "OrderedDict[str, Tuple[Optional[str], Optional[str]]]" = OrderedDict()
        for key, item in zip(keys, assignments):
            if key in answers or key in misses:
                continue
            hit = self._get_from_cache(key)
            if hit is not None:
                self._cache_hits += 1
                answers[key] = hit
            else:
                self._cache_misses += 1
                misses[key] = item

        # never spend a call that isn't charged to somebody's quota
        if misses and self.client is not None and quota_keys:
            pending = list(misses.items())
            for batch_no in range(0, len(pending), BATCH_SIZE):
                if batch_no // BATCH_SIZE >= max_batches:
                    break
                if deadline is not None and time.monotonic() >= deadline:
                    break
                if not self._take_budget(quota_keys):
                    log.warning("OpenAI quota spent, using rule-based categorization")
                    break
                batch = pending[batch_no:batch_no + BATCH_SIZE]
                results = await self._ask(
                    [item for _, item in batch], available_categories, deadline
                )
                # results line up with this batch, which is this caller's own list
                for (key, _), result in zip(batch, results):
                    answers[key] = result
                    if result[0] is not None:
                        self._add_to_cache(key, result)

        return [answers.get(key, (None, 0.0, ["not_asked"])) for key in keys]

    async def _ask(self, items, available_categories, deadline):
        """One API call for `items`; returns one result per item, in order."""
        sanitized_assignments = [(self.sanitize_input(n), self.sanitize_input(t)) for n, t in items]
        sanitized_categories = [self.sanitize_input(c) for c in available_categories]
        prompt = _build_prompt(sanitized_assignments, sanitized_categories)
        timeout = OPENAI_TIMEOUT_SECONDS
        if deadline is not None:
            timeout = max(1.0, min(timeout, deadline - time.monotonic()))
        try:
            completion = await asyncio.wait_for(
                self.client.chat.completions.create(
                    model="gpt-4o-mini",
                    temperature=0.1,
                    max_tokens=80 * len(items) + 50,
                    messages=[
                        {"role": "system", "content": SYSTEM_MESSAGE},
                        {"role": "user", "content": prompt},
                    ],
                ),
                timeout,
            )
            response = (completion.choices[0].message.content or "")[:20000]
        except Exception as e:
            # no message text: it can carry request details
            log.warning("OpenAI call failed: %s", type(e).__name__)
            return [(None, 0.0, ["api_error"]) for _ in items]
        return _parse_response(response, len(items), available_categories)

    def _get_from_cache(self, key: str) -> Optional[Tuple[Optional[str], float, List[str]]]:
        with self._lock:
            entry = self._cache.get(key)
            if entry is None:
                return None
            timestamp, result = entry
            if time.monotonic() - timestamp > self._cache_ttl:
                del self._cache[key]
                return None
            self._cache.move_to_end(key)
            return result

    def _add_to_cache(self, key: str, result) -> None:
        with self._lock:
            self._cache[key] = (time.monotonic(), (result[0], result[1], list(result[2])))
            self._cache.move_to_end(key)
            while len(self._cache) > self._cache_max:
                self._cache.popitem(last=False)

    def get_cache_stats(self) -> dict:
        total = self._cache_hits + self._cache_misses
        return {
            "cache_size": len(self._cache),
            "cache_hits": self._cache_hits,
            "cache_misses": self._cache_misses,
            "hit_ratio": self._cache_hits / total if total else 0,
        }

    def clear_cache(self) -> None:
        with self._lock:
            self._cache.clear()

    @staticmethod
    def should_use_openai(rule_based_confidence: float) -> bool:
        """Determine if OpenAI should be used based on rule-based confidence."""
        return rule_based_confidence < 0.5  # Only use OpenAI for truly ambiguous cases


SYSTEM_MESSAGE = (
    "You are a helpful teaching assistant that categorizes academic assignments. "
    "Only respond with the exact format specified."
)


def _build_prompt(sanitized_assignments, sanitized_categories) -> str:
    prompt = """Given these assignments:

"""
    for i, (name, type_) in enumerate(sanitized_assignments, 1):
        prompt += f"{i}. Name: {name}\n   Type: {type_ or 'Not specified'}\n\n"

    # Present categories as a numbered list
    prompt += "Available categories (REFERENCE BY NUMBER ONLY):\n"
    for i, category in enumerate(sanitized_categories, 1):
        prompt += f"{i}. {category}\n"

    prompt += """
==============================================================
⚠️ CRITICAL INSTRUCTION - READ CAREFULLY ⚠️
==============================================================
YOU MUST RESPOND WITH THE CATEGORY NUMBER, NOT THE NAME.

For each assignment above, categorize it into one of the available categories.
Respond with one categorization per assignment, with a blank line between each.
Number each categorization with the assignment number.

Use this EXACT format for each assignment:

Assignment Number: [number]
Category Number: [category number from the list above]
Confidence: [number 0-1]
Reasons: [brief comma-separated list]

Example:
Assignment Number: a
Category Number: 2
Confidence: 0.95
Reasons: quiz in name, numbered assessment

Remember:
- ALWAYS use the CATEGORY NUMBER from the numbered list above
- DO NOT write out the category names in your response
- Include all four lines per assignment
- Confidence should be a decimal between 0 and 1
- Leave a blank line between assignments
"""
    return prompt


def _parse_response(response: str, n: int, available_categories: List[str]):
    """One (category, confidence, reasons) per assignment 1..n, matched by its number in the reply."""
    by_number: dict = {}
    for block in re.split(r'\n\s*\n', response.strip()):
        m = re.search(r'Assignment\s*(?:Number)?:\s*(\d{1,4})', block, re.IGNORECASE)
        if m and int(m.group(1)) not in by_number:
            by_number[int(m.group(1))] = block

    results = []
    for number in range(1, n + 1):
        block = by_number.get(number)
        if not block:
            results.append((None, 0.0, ["missing_categorization"]))
            continue
        category_match = re.search(r'Category\s*(?:Number)?:\s*(\d{1,4})', block)
        confidence_match = re.search(r'Confidence:\s*([0-9]*\.?[0-9]+)', block)
        reasons_match = re.search(r'Reasons:\s*([^\n]+)', block)
        if not (category_match and confidence_match and reasons_match):
            results.append((None, 0.0, ["parsing_error"]))
            continue
        category_num = int(category_match.group(1))
        try:
            confidence = min(max(float(confidence_match.group(1)), 0.0), 1.0)
        except ValueError:
            results.append((None, 0.0, ["parsing_error"]))
            continue
        reasons = [r.strip()[:100] for r in reasons_match.group(1).split(',')][:10]
        # the number maps back to the caller's own category name, never text from the reply
        if 1 <= category_num <= len(available_categories):
            results.append((available_categories[category_num - 1], confidence, reasons))
        else:
            results.append((None, 0.0, ["invalid_category_number"]))
    return results
