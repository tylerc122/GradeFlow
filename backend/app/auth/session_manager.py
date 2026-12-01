"""
Controls session management i.e login, logout, etc.

Sessions live in Postgres (user_sessions), keyed by a SHA-256 of a random cookie token.
Rate limiting is in memory: the API runs as a single process, so that's exact, and it
resets on restart, which is fine for what it protects.
"""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import logging
import secrets
import threading
import time
from collections import deque
from datetime import datetime, timedelta
from typing import Optional

import bcrypt
from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from .. import config
from ..database.database import get_db
from ..database.models import UserSession

log = logging.getLogger("gradeflow.auth")

BCRYPT_ROUNDS = 12
# bcrypt only looks at the first 72 bytes; older bcrypt versions truncated silently,
# bcrypt 5 raises instead, so verification truncates to keep old hashes working
BCRYPT_MAX_BYTES = 72
# verified against when the account doesn't exist, so a miss costs the same time as a hit
_DUMMY_HASH = bcrypt.hashpw(b"not-a-real-password", bcrypt.gensalt(BCRYPT_ROUNDS))


def proxy_secret_ok(provided: Optional[str]) -> bool:
    """Constant-time check of the X-GF-Proxy-Secret header against GF_PROXY_SECRET."""
    if not config.PROXY_SECRET or provided is None:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), config.PROXY_SECRET.encode("utf-8"))


def client_ip(request: Request) -> str:
    """
    The visitor's IP for rate limiting. Requests arrive browser -> Vercel -> Cloudflare -> api, so
    the peer (and CF-Connecting-IP) is Vercel's. The Vercel middleware puts the visitor's IP in
    X-GF-Client-IP, and that's only believed when the request also carries the proxy secret.
    Anything else falls back to the direct peer.
    """
    peer = request.client.host if request.client else "unknown"
    if not proxy_secret_ok(request.headers.get("x-gf-proxy-secret")):
        return peer
    claimed = request.headers.get("x-gf-client-ip", "").strip()
    try:
        return str(ipaddress.ip_address(claimed))
    except ValueError:
        return peer


class RateLimiter:
    """Sliding-window limiter kept in memory."""

    MAX_KEYS = 50_000  # hard cap so a flood of spoofed keys can't eat memory

    def __init__(self):
        self._hits: dict[str, deque] = {}
        self._lock = threading.Lock()
        self._last_sweep = time.monotonic()

    def _sweep(self, now: float, horizon: float = 3600):
        if now - self._last_sweep < 60 and len(self._hits) < self.MAX_KEYS:
            return
        self._last_sweep = now
        for key in [k for k, q in self._hits.items() if not q or now - q[-1] > horizon]:
            del self._hits[key]
        if len(self._hits) >= self.MAX_KEYS:
            self._hits.clear()

    def hit(self, key: str, max_requests: int, period: int) -> bool:
        """Record a hit. Returns True if the key is now over its limit."""
        now = time.monotonic()
        with self._lock:
            self._sweep(now)
            q = self._hits.setdefault(key, deque())
            while q and now - q[0] > period:
                q.popleft()
            if len(q) >= max_requests:
                return True
            q.append(now)
            return False

    def count(self, key: str, period: int) -> int:
        now = time.monotonic()
        with self._lock:
            q = self._hits.get(key)
            if not q:
                return 0
            while q and now - q[0] > period:
                q.popleft()
            return len(q)

    def reset(self, key: str):
        with self._lock:
            self._hits.pop(key, None)

    def limit_request(self, request: Request, max_requests: int = 100, period: int = 60, bucket: str = "global"):
        """Raise 429 when the client IP is over the limit for this bucket."""
        if self.hit(f"{bucket}:{client_ip(request)}", max_requests, period):
            raise HTTPException(status_code=429, detail="Too many requests")
        return True


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class SessionManager:
    def __init__(self):
        self.session_duration = timedelta(seconds=config.SESSION_TTL_SECONDS)
        self.rate_limiter = RateLimiter()
        self.cookie_name = config.SESSION_COOKIE_NAME

    # sessions

    def create_session(self, user_id: int, response: Response, db: Session) -> str:
        """Create a new session for a user and set the cookie on the response."""
        token = secrets.token_urlsafe(32)
        now = datetime.utcnow()
        # opportunistic cleanup of expired rows
        db.query(UserSession).filter(UserSession.expires_at < now).delete(synchronize_session=False)
        db.add(UserSession(
            token_hash=_hash_token(token),
            user_id=user_id,
            created_at=now,
            expires_at=now + self.session_duration,
        ))
        db.commit()

        # host-only (no Domain), so it only ever goes back to the host that set it
        response.set_cookie(
            key=self.cookie_name,
            value=token,
            max_age=int(self.session_duration.total_seconds()),
            path="/",
            httponly=True,
            secure=config.COOKIE_SECURE,
            samesite="lax",
        )
        return token

    def get_user_id(self, request: Request, db: Session) -> Optional[int]:
        """Get user ID from session"""
        token = request.cookies.get(self.cookie_name)
        if not token or len(token) > 128:
            return None
        row = db.query(UserSession).filter(
            UserSession.token_hash == _hash_token(token),
            UserSession.expires_at > datetime.utcnow(),
        ).first()
        return row.user_id if row else None

    def end_session(self, request: Request, response: Response, db: Session):
        """End a user session"""
        token = request.cookies.get(self.cookie_name)
        if token:
            db.query(UserSession).filter(UserSession.token_hash == _hash_token(token)).delete(
                synchronize_session=False
            )
            db.commit()
        self.clear_cookie(response)

    def end_all_sessions(self, user_id: int, db: Session):
        db.query(UserSession).filter(UserSession.user_id == user_id).delete(synchronize_session=False)

    def clear_cookie(self, response: Response):
        response.delete_cookie(
            key=self.cookie_name, path="/", httponly=True, secure=config.COOKIE_SECURE, samesite="lax"
        )

    # passwords

    def hash_password(self, password: str) -> str:
        """Hash a password (callers make sure it's <= 72 bytes)"""
        return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(BCRYPT_ROUNDS)).decode("ascii")

    def verify_password(self, plain_password: str, hashed_password: Optional[str]) -> bool:
        """Verify a password against its hash. Always costs one bcrypt check."""
        candidate = plain_password.encode("utf-8")[:BCRYPT_MAX_BYTES]
        if not hashed_password:
            bcrypt.checkpw(candidate, _DUMMY_HASH)
            return False
        try:
            return bcrypt.checkpw(candidate, hashed_password.encode("ascii"))
        except (ValueError, UnicodeEncodeError):
            log.warning("unreadable password hash in the users table")
            return False

    # dependency

    def require_auth(self, request: Request, db: Session = Depends(get_db)) -> int:
        """Dependency for protected routes"""
        user_id = self.get_user_id(request, db)
        if not user_id:
            raise HTTPException(status_code=401, detail="Not authenticated")
        return user_id


# Create a global session manager instance
session_manager = SessionManager()
