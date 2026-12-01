"""
A fallback to category_matcher.py, if regex patterns are not sufficient, 4o mini will attempt to categorize the assignment
Also utlizes caching to improve performance for repeated categorization requests

Optional: with no OPENAI_API_KEY every call returns "no suggestion" and the rule-based result is used.
The cache is in memory only (the container's filesystem is read-only), and a global hourly budget
caps how many API calls anyone can make us spend.
"""
import asyncio
import hashlib
import logging
import os
import re
import threading
import time
from collections import OrderedDict, deque
from typing import List, Optional, Tuple

from openai import OpenAI

from .. import config

log = logging.getLogger("gradeflow.openai")

MAX_CATEGORIES = 50


class OpenAICategorizer:
    def __init__(self, api_key: Optional[str] = None):
        api_key = api_key or os.getenv('OPENAI_API_KEY')
        if not api_key:
            log.info("no OpenAI API key, using rule-based categorization only")
            self.client = None
        else:
            # short timeout, no hidden retries: a slow OpenAI shouldn't hold requests open
            self.client = OpenAI(api_key=api_key, timeout=15.0, max_retries=0)

        self.max_calls_per_hour = config.OPENAI_MAX_CALLS_PER_HOUR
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

    def _take_budget(self) -> bool:
        """Reserve one API call from the global hourly budget. False when it's spent."""
        now = time.monotonic()
        with self._lock:
            while self._calls and now - self._calls[0] > 3600:
                self._calls.popleft()
            if len(self._calls) >= self.max_calls_per_hour:
                return False
            self._calls.append(now)
            return True

    async def suggest_categories_batch(self,
                                    assignments: List[Tuple[str, Optional[str]]],
                                    available_categories: List[str]) -> List[Tuple[Optional[str], float, List[str]]]:
        """Process multiple assignments in a single API call"""
        empty = [(None, 0.0, []) for _ in assignments]
        if not self.client or not assignments:
            return empty

        # Input validation
        if (
            not available_categories
            or len(available_categories) > MAX_CATEGORIES
            or not all(isinstance(c, str) for c in available_categories)
        ):
            return empty

        valid_assignments = []
        for assignment in assignments:
            if not isinstance(assignment, tuple) or len(assignment) != 2:
                continue
            name, type_ = assignment
            if not isinstance(name, (str, type(None))):
                continue
            valid_assignments.append(assignment)
        if len(valid_assignments) != len(assignments):
            return empty

        cache_key = self._create_cache_key(valid_assignments, available_categories)
        cached_result = self._get_from_cache(cache_key)
        if cached_result is not None:
            self._cache_hits += 1
            return cached_result
        self._cache_misses += 1

        if not self._take_budget():
            log.warning("OpenAI hourly budget spent, using rule-based categorization")
            return empty

        sanitized_assignments = [
            (self.sanitize_input(name), self.sanitize_input(type_)) for name, type_ in valid_assignments
        ]
        sanitized_categories = [self.sanitize_input(category) for category in available_categories]

        system_message = "You are a helpful teaching assistant that categorizes academic assignments. Only respond with the exact format specified."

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

        try:
            completion = await asyncio.to_thread(
                self.client.chat.completions.create,
                model="gpt-4o-mini",
                temperature=0.1,
                max_tokens=80 * len(sanitized_assignments) + 50,
                messages=[
                    {"role": "system", "content": system_message},
                    {"role": "user", "content": prompt}
                ]
            )
            response = (completion.choices[0].message.content or "")[:20000]
        except Exception as e:
            # no message text: it can carry request details
            log.warning("OpenAI call failed: %s", type(e).__name__)
            return [(None, 0.0, ["api_error"]) for _ in valid_assignments]

        results = []
        categorizations = re.split(r'\n\s*\n', response.strip())
        for i in range(len(sanitized_assignments)):
            assignment_index = i + 1
            matching_categorization = None
            for cat in categorizations:
                assignment_match = re.search(r'Assignment\s*(?:Number)?:\s*(\d{1,4})', cat, re.IGNORECASE)
                if assignment_match and int(assignment_match.group(1)) == assignment_index:
                    matching_categorization = cat
                    break

            if not matching_categorization:
                results.append((None, 0.0, ["missing_categorization"]))
                continue

            category_match = re.search(r'Category\s*(?:Number)?:\s*(\d{1,4})', matching_categorization)
            confidence_match = re.search(r'Confidence:\s*([0-9]*\.?[0-9]+)', matching_categorization)
            reasons_match = re.search(r'Reasons:\s*([^\n]+)', matching_categorization)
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

            # Convert category number back to the caller's own category name
            if 1 <= category_num <= len(available_categories):
                results.append((available_categories[category_num - 1], confidence, reasons))
            else:
                results.append((None, 0.0, ["invalid_category_number"]))

        self._add_to_cache(cache_key, results)
        return results

    def _create_cache_key(self, assignments: List[Tuple[str, Optional[str]]], categories: List[str]) -> str:
        """Deterministic cache key from assignments and categories"""
        sorted_assignments = sorted([(name or "", type_ or "") for name, type_ in assignments])
        assignments_str = ";".join([f"{name}|{type_}" for name, type_ in sorted_assignments])
        categories_str = ",".join(sorted(categories))
        return hashlib.sha256(f"{assignments_str}\x00{categories_str}".encode("utf-8")).hexdigest()

    def _get_from_cache(self, key: str) -> Optional[List[Tuple[Optional[str], float, List[str]]]]:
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
            self._cache[key] = (time.monotonic(), result)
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
