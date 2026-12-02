"""
Timezone names and showing stored UTC times in the user's zone.
"""
import logging
from datetime import datetime, timezone
from functools import lru_cache
from zoneinfo import ZoneInfo, available_timezones

log = logging.getLogger("gradeflow.tz")


@lru_cache(maxsize=1)
def _valid_zones() -> frozenset:
    return frozenset(available_timezones()) | {"UTC"}


def is_valid_timezone(tz: str | None) -> bool:
    return isinstance(tz, str) and len(tz) <= 64 and tz in _valid_zones()


def clean_timezone(tz: str | None, default: str = "UTC") -> str:
    """Return tz if it's a real IANA zone name, otherwise the default."""
    return tz if is_valid_timezone(tz) else default


def utcnow() -> datetime:
    """Naive UTC now, which is how every timestamp column is stored."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def format_datetime_for_response(utc_dt: datetime | None, timezone_str: str = "UTC") -> str | None:
    """ISO string of a stored (naive UTC) datetime in the user's zone. UTC ones stay naive."""
    if not utc_dt:
        return None
    if timezone_str and timezone_str != "UTC" and is_valid_timezone(timezone_str):
        try:
            aware = utc_dt if utc_dt.tzinfo is not None else utc_dt.replace(tzinfo=timezone.utc)
            utc_dt = aware.astimezone(ZoneInfo(timezone_str))
        except Exception:
            log.warning("timezone conversion failed")
    return utc_dt.isoformat()
