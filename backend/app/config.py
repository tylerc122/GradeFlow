"""
Settings, all read from the environment once at startup.

Production is the default: anything that loosens security (docs, non-Secure cookies, localhost
origins) has to be turned on explicitly.
"""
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


def _float(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return float(raw)


def _list(name: str, default: str) -> list[str]:
    raw = os.getenv(name, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


def _secret(name: str) -> str:
    """A secret from NAME_FILE (a Docker secret under /run/secrets) or, failing that, the NAME env var."""
    path = os.getenv(f"{name}_FILE")
    if path:
        try:
            with open(path, encoding="utf-8") as fh:
                return fh.read().strip()
        except OSError as e:
            sys.exit(f"can't read {name}_FILE: {e.strerror}")
    return os.getenv(name, "").strip()


ENV = os.getenv("ENV", "production").strip().lower()
IS_DEV = ENV == "development"
# set by alembic/env.py: the migration run needs DATABASE_URL and nothing else
MIGRATIONS_ONLY = os.getenv("GF_MIGRATIONS_ONLY") == "1"
_RELAXED = IS_DEV or MIGRATIONS_ONLY

# Signs the short-lived OAuth state cookie. Must be stable across restarts in prod.
SECRET_KEY = _secret("SECRET_KEY")
if not SECRET_KEY:
    if _RELAXED:
        SECRET_KEY = secrets.token_urlsafe(32)
    else:
        sys.exit("SECRET_KEY must be set outside development")
elif len(SECRET_KEY) < 32 and not _RELAXED:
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
# the password can come from a file instead of sitting in the URL
_db_password = _secret("DATABASE_PASSWORD")
if _db_password and not DATABASE_URL.startswith("sqlite"):
    from sqlalchemy.engine import make_url

    DATABASE_URL = make_url(DATABASE_URL).set(password=_db_password).render_as_string(hide_password=False)

# Every /api request has to carry this shared secret in X-GF-Proxy-Secret. Only the Vercel
# middleware (and the dev Vite proxy) know it, so the tunnel hostname is useless on its own,
# and only a request that carries it may name the visitor's IP (X-Real-IP, set by Vercel, or
# X-GF-Client-IP from the dev proxy).
PROXY_SECRET = _secret("GF_PROXY_SECRET")
if not PROXY_SECRET and not _RELAXED:
    sys.exit("GF_PROXY_SECRET must be set outside development")
if PROXY_SECRET and len(PROXY_SECRET) < 32:
    sys.exit("GF_PROXY_SECRET must be at least 32 characters")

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

# Google OAuth
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = _secret("GOOGLE_CLIENT_SECRET")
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
# failed logins, per 15 min. The hard lock is per (account, IP), so a stranger can't lock the
# owner out; past the per-account threshold every attempt on that account is just slowed down.
RATE_LIMIT_LOGIN_FAILS_PER_EMAIL_IP = _int("LOGIN_FAILS_PER_EMAIL_IP", 10)
LOGIN_SLOWDOWN_AFTER_FAILS = _int("LOGIN_SLOWDOWN_AFTER_FAILS", 30)
LOGIN_SLOWDOWN_SECONDS = _float("LOGIN_SLOWDOWN_SECONDS", 2.0)
RATE_LIMIT_REGISTER = _int("RATE_LIMIT_REGISTER", 20)        # per hour per IP
RATE_LIMIT_CALCULATE = _int("RATE_LIMIT_CALCULATE", 30)      # per minute per IP
OPENAI_API_KEY = _secret("OPENAI_API_KEY")
# a small, cheap model is plenty: each call just picks category numbers for up to 25 names.
# Reasoning off keeps it fast and cheap (set it blank for a model that has no reasoning setting)
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "").strip() or "gpt-6-luna"
OPENAI_REASONING_EFFORT = os.getenv("OPENAI_REASONING_EFFORT", "none").strip()
OPENAI_MAX_CALLS_PER_HOUR = _int("OPENAI_MAX_CALLS_PER_HOUR", 300)  # global spend guard
# per IP /64 and per account, each. Only signed-in users ever reach OpenAI
OPENAI_CALLS_PER_CLIENT_PER_HOUR = _int("OPENAI_CALLS_PER_CLIENT_PER_HOUR", 10)

# Input caps
MAX_BODY_BYTES = _int("MAX_BODY_BYTES", 1024 * 1024)         # 1 MiB for any request body
MAX_RAW_TEXT_CHARS = _int("MAX_RAW_TEXT_CHARS", 50_000)      # pasted Blackboard text
