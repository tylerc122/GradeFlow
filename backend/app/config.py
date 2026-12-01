"""
Settings, all read from the environment once at startup.

Production is the default: anything that loosens security (docs, non-Secure cookies, localhost
origins) has to be turned on explicitly.
"""
import ipaddress
import os
import secrets
import sys


def _bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return int(raw)


def _list(name: str, default: str) -> list[str]:
    raw = os.getenv(name, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


ENV = os.getenv("ENV", "production").strip().lower()
IS_DEV = ENV == "development"

# Signs the short-lived OAuth state cookie. Must be stable across restarts in prod.
SECRET_KEY = os.getenv("SECRET_KEY", "")
if not SECRET_KEY:
    if IS_DEV:
        SECRET_KEY = secrets.token_urlsafe(32)
    else:
        sys.exit("SECRET_KEY must be set outside development")
elif len(SECRET_KEY) < 32 and not IS_DEV:
    sys.exit("SECRET_KEY must be at least 32 characters")

DATABASE_URL = os.getenv("DATABASE_URL", "")
if not DATABASE_URL:
    if IS_DEV:
        DATABASE_URL = "sqlite:///./grades.db"
    else:
        sys.exit("DATABASE_URL must be set outside development")
# old DigitalOcean-style URLs, use the psycopg 3 driver
for _prefix in ("postgres://", "postgresql://"):
    if DATABASE_URL.startswith(_prefix):
        DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL[len(_prefix):]
        break

# Origins allowed to make credentialed / state-changing requests (CORS + CSRF origin check).
ALLOWED_ORIGINS = [
    o.lower().rstrip("/")
    for o in _list("ALLOWED_ORIGINS", "https://www.gradeflow.org,https://gradeflow.org")
]
if "*" in ALLOWED_ORIGINS:
    sys.exit("ALLOWED_ORIGINS can't be * (cookies are sent with credentialed requests)")

# Session cookie. Secure is on unless explicitly turned off (dev over plain http).
COOKIE_SECURE = _bool("COOKIE_SECURE", True)
SESSION_COOKIE_NAME = "__Host-gf_session" if COOKIE_SECURE else "gf_session"
OAUTH_STATE_COOKIE_NAME = "__Host-gf_oauth" if COOKIE_SECURE else "gf_oauth"
SESSION_TTL_SECONDS = _int("SESSION_TTL_SECONDS", 7 * 24 * 3600)

# Only these peers may tell us the real client IP (CF-Connecting-IP / X-Forwarded-For).
# In the compose setup that's the cloudflared container's fixed address.
TRUSTED_PROXIES = [ipaddress.ip_network(p, strict=False) for p in _list("TRUSTED_PROXIES", "")]

# Google OAuth
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "")
GOOGLE_REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI", "")
FRONTEND_URL = os.getenv("FRONTEND_URL", "").rstrip("/")
FRONTEND_SUCCESS_PATH = os.getenv("FRONTEND_SUCCESS_PATH", "/calculator")
FRONTEND_ERROR_PATH = os.getenv("FRONTEND_ERROR_PATH", "/login?error=google_auth_failed")
if FRONTEND_URL and not IS_DEV and not FRONTEND_URL.startswith("https://"):
    sys.exit("FRONTEND_URL must be https outside development")
for _path in (FRONTEND_SUCCESS_PATH, FRONTEND_ERROR_PATH):
    # must be a local path, never a full URL or protocol-relative //host
    if not _path.startswith("/") or _path.startswith("//") or "\\" in _path:
        sys.exit("FRONTEND_*_PATH must be a local path starting with a single /")

# Rate limits (requests per window per client IP)
RATE_LIMIT_GLOBAL = _int("RATE_LIMIT_GLOBAL", 300)          # per minute, every /api route
RATE_LIMIT_LOGIN = _int("LOGIN_RATE_LIMIT_MAX", 20)          # per minute per IP
RATE_LIMIT_LOGIN_FAILS_PER_EMAIL = _int("LOGIN_FAILS_PER_EMAIL", 10)  # per 15 min per account
RATE_LIMIT_REGISTER = _int("RATE_LIMIT_REGISTER", 20)        # per hour per IP
RATE_LIMIT_CALCULATE = _int("RATE_LIMIT_CALCULATE", 30)      # per minute per IP
OPENAI_MAX_CALLS_PER_HOUR = _int("OPENAI_MAX_CALLS_PER_HOUR", 300)  # global spend guard

# Input caps
MAX_BODY_BYTES = _int("MAX_BODY_BYTES", 1024 * 1024)         # 1 MiB for any request body
MAX_RAW_TEXT_CHARS = _int("MAX_RAW_TEXT_CHARS", 200_000)     # pasted Blackboard text
