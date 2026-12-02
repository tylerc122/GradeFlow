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
from collections import OrderedDict, deque
from datetime import datetime, timedelta
from typing import Optional

import bcrypt
from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from .. import config
from ..database.database import get_db
from ..database.models import User, UserSession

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


def ip_key(addr: str) -> str:
    """
    What a rate limit is keyed by for one address. IPv4 is the address itself (/32). IPv6 is its /64:
    one subscriber normally gets a whole /64 (often far more), so keying by the full address would
    let anyone rotate the low 64 bits and get a fresh bucket per request. IPv4-mapped IPv6
    (::ffff:1.2.3.4) counts as the IPv4 address. Anything unparseable is returned as is.
    """
    try:
        ip = ipaddress.ip_address(addr.strip())
    except (ValueError, AttributeError):
        return addr
    if ip.version == 6:
        if ip.ipv4_mapped is not None:
            return str(ip.ipv4_mapped)
        return str(ipaddress.IPv6Network(f"{ip}/64", strict=False))
    return str(ip)


def client_ip(request: Request) -> str:
    """
    The visitor IP for rate limiting. Requests arrive browser -> Vercel -> Cloudflare -> api, so the
    peer (and CF-Connecting-IP) is Vercel. On an external rewrite Vercel sets X-Real-IP to the
    visitor itself (vercel.json also deletes every client x-gf-* header and sets the proxy secret),
    and the Vite dev proxy sends X-Real-IP and X-GF-Client-IP. Either is only believed when the
    request carries the proxy secret: X-Real-IP first, then X-GF-Client-IP, then the direct peer.
    X-Forwarded-For is never read (its first entry is whatever the client wrote).
    IPv6 comes back as its /64 (see ip_key), so every per-IP limit treats one /64 as one client.
    """
    peer = ip_key(request.client.host) if request.client else "unknown"
    if not proxy_secret_ok(request.headers.get("x-gf-proxy-secret")):
        return peer
    for header in ("x-real-ip", "x-gf-client-ip"):
        claimed = request.headers.get(header, "").strip()
        try:
            ipaddress.ip_address(claimed)
        except ValueError:
            continue
        return ip_key(claimed)
    return peer


class RateLimiter:
    """
    Sliding-window limiter kept in memory (the API is one process, see the Dockerfile).

    Bounded two ways so attacker-chosen keys can't eat memory or wipe everyone's state:
    each key keeps at most `max_requests` timestamps, and past MAX_KEYS the least recently
    used keys are evicted one at a time (an active lockout keeps getting touched, so it stays).
    """

    MAX_KEYS = 50_000

    def __init__(self, max_keys: int = MAX_KEYS):
        self.max_keys = max_keys
        self._hits: "OrderedDict[str, deque]" = OrderedDict()
        self._lock = threading.Lock()

    def _queue(self, key: str, cap: int, create: bool) -> Optional[deque]:
        q = self._hits.get(key)
        if q is None:
            if not create:
                return None
            q = deque(maxlen=max(1, cap))
            self._hits[key] = q
            while len(self._hits) > self.max_keys:
                self._hits.popitem(last=False)
        else:
            if q.maxlen is not None and q.maxlen < cap:
                q = deque(q, maxlen=cap)
                self._hits[key] = q
            self._hits.move_to_end(key)
        return q

    @staticmethod
    def _trim(q: deque, now: float, period: float):
        while q and now - q[0] > period:
            q.popleft()

    def hit(self, key: str, max_requests: int, period: int) -> bool:
        """Record a hit. Returns True (and doesn't record) if the key is already at its limit."""
        now = time.monotonic()
        with self._lock:
            q = self._queue(key, max_requests, create=True)
            self._trim(q, now, period)
            if len(q) >= max_requests:
                return True
            q.append(now)
            return False

    def record(self, key: str, period: int, cap: int):
        """Record an event without a limit check (failure counters). Keeps at most `cap` of them."""
        now = time.monotonic()
        with self._lock:
            q = self._queue(key, cap, create=True)
            self._trim(q, now, period)
            q.append(now)

    def count(self, key: str, period: int) -> int:
        now = time.monotonic()
        with self._lock:
            q = self._queue(key, 1, create=False)
            if q is None:
                return 0
            self._trim(q, now, period)
            return len(q)

    def reset(self, key: str):
        with self._lock:
            self._hits.pop(key, None)

    def __len__(self):
        return len(self._hits)

    def limit_request(self, request: Request, max_requests: int = 100, period: int = 60, bucket: str = "global"):
        """Raise 429 when the client IP is over the limit for this bucket."""
        if self.hit(f"{bucket}:{client_ip(request)}", max_requests, period):
            raise HTTPException(status_code=429, detail="Too many requests", headers={"Retry-After": str(period)})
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
        # disabled accounts lose their sessions right away, not when the cookie expires
        row = (
            db.query(UserSession.user_id)
            .join(User, User.id == UserSession.user_id)
            .filter(
                UserSession.token_hash == _hash_token(token),
                UserSession.expires_at > datetime.utcnow(),
                User.is_active.isnot(False),
            )
            .first()
        )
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
