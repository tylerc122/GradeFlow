"""
Main entry point for the API.

Migrations run from the container entrypoint (docker-entrypoint.sh), not on import.
"""
import logging
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.sessions import SessionMiddleware
from starlette.responses import JSONResponse, PlainTextResponse

from . import config
from .auth.session_manager import client_ip, proxy_secret_ok, session_manager
from .routes.auth import router as auth_router
from .routes.grades import router as grades_router
from .routes.users import router as users_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
log = logging.getLogger("gradeflow")

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
ALLOWED_ORIGINS = set(config.ALLOWED_ORIGINS)

SECURITY_HEADERS = [
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
    (b"content-security-policy", b"default-src 'none'; frame-ancestors 'none'"),
    (b"cross-origin-opener-policy", b"same-origin"),
]
if config.COOKIE_SECURE:
    SECURITY_HEADERS.append((b"strict-transport-security", b"max-age=31536000"))


async def _send_json(send, status: int, detail: str, extra_headers=()):
    body = JSONResponse({"detail": detail}).body
    headers = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(body)).encode()),
        *extra_headers,
    ]
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})


class BodySizeLimitMiddleware:
    """Rejects bodies over MAX_BODY_BYTES, by Content-Length up front and by counting for chunked uploads."""

    def __init__(self, app, max_bytes: int):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        for name, value in scope.get("headers", []):
            if name == b"content-length":
                try:
                    too_big = int(value) > self.max_bytes
                except ValueError:
                    return await _send_json(send, 400, "Bad Content-Length")
                if too_big:
                    return await _send_json(send, 413, "Request body is too large")

        received = 0
        response_started = False
        rejected = False

        async def limited_receive():
            nonlocal received, rejected
            if rejected:
                return {"type": "http.disconnect"}
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    # answer 413 ourselves and tell the app the client went away, so it stops
                    # reading (FastAPI would turn an exception here into a generic 400)
                    rejected = True
                    if not response_started:
                        await _send_json(send, 413, "Request body is too large")
                    return {"type": "http.disconnect"}
            return message

        async def guarded_send(message):
            nonlocal response_started
            if rejected:
                return
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        await self.app(scope, limited_receive, guarded_send)


class SecurityHeadersMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = [
                    (k, v) for k, v in message.get("headers", [])
                    if k.lower() != b"server"
                ]
                headers.extend(SECURITY_HEADERS)
                if scope.get("path", "").startswith("/api"):
                    headers.append((b"cache-control", b"no-store"))
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_with_headers)


def _origin_of(url: str) -> str:
    try:
        parts = urlsplit(url)
    except ValueError:
        return ""
    if not parts.scheme or not parts.netloc:
        return ""
    return f"{parts.scheme}://{parts.netloc}".lower()


class ProxySecretMiddleware:
    """
    Every request must carry X-GF-Proxy-Secret (added by the Vercel middleware / dev Vite proxy),
    so the tunnel hostname can't be used to skip Vercel. The one exception is the container
    healthcheck: GET / from inside the container itself.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        if not config.PROXY_SECRET and config.IS_DEV:
            return await self.app(scope, receive, send)
        peer = (scope.get("client") or ("", 0))[0]
        if scope.get("path") == "/" and scope["method"] in ("GET", "HEAD") and peer in ("127.0.0.1", "::1"):
            return await self.app(scope, receive, send)
        provided = None
        for name, value in scope.get("headers", []):
            if name == b"x-gf-proxy-secret":
                provided = value.decode("latin-1")
                break
        if not proxy_secret_ok(provided):
            return await _send_json(send, 403, "Forbidden")
        return await self.app(scope, receive, send)


class CSRFOriginMiddleware:
    """
    State-changing requests must come from one of our own origins.

    Browsers send Origin on every cross-origin request and on same-origin POST/PUT/PATCH/DELETE,
    and the Vercel rewrite passes it through. Referer is the fallback only for the rare client that
    leaves Origin out entirely; an explicit `Origin: null` is refused. A request with neither is refused. Together with SameSite=Lax cookies this
    stops another site from making a signed-in user's browser change their data.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in UNSAFE_METHODS:
            return await self.app(scope, receive, send)

        headers = {k: v for k, v in scope.get("headers", []) if k in (b"origin", b"referer")}
        if b"origin" in headers:
            # an Origin header, even an empty one or "null" (sandboxed frames, data: URLs,
            # cross-origin redirects), is the browser's answer: never second-guess it with Referer
            origin = headers[b"origin"].decode("latin-1").strip().lower()
        else:
            origin = _origin_of(headers.get(b"referer", b"").decode("latin-1"))
        if origin not in ALLOWED_ORIGINS:
            return await _send_json(send, 403, "Cross-site request blocked")
        return await self.app(scope, receive, send)


class RateLimitMiddleware:
    """Per-IP limit on every /api route."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope.get("path", "").startswith("/api"):
            return await self.app(scope, receive, send)
        ip = client_ip(Request(scope))
        if session_manager.rate_limiter.hit(f"global:{ip}", config.RATE_LIMIT_GLOBAL, 60):
            return await _send_json(send, 429, "Too many requests", [(b"retry-after", b"60")])
        return await self.app(scope, receive, send)


class BlockDotFilesMiddleware:
    """Block requests to hidden files/directories (scanners probing for .env, .git, ...)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and "/." in scope.get("path", ""):
            response = PlainTextResponse("Forbidden", status_code=403)
            return await response(scope, receive, send)
        return await self.app(scope, receive, send)


app = FastAPI(
    title="Grade Calculator API",
    docs_url="/docs" if config.IS_DEV else None,
    redoc_url=None,
    openapi_url="/openapi.json" if config.IS_DEV else None,
)


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=getattr(exc, "headers", None))


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    # same shape as FastAPI's default, minus the echoed input (which can be a password)
    errors = [
        {"loc": list(err.get("loc", [])), "msg": err.get("msg", ""), "type": err.get("type", "")}
        for err in exc.errors()
    ]
    return JSONResponse({"detail": errors}, status_code=422)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    log.exception("unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse({"detail": "Internal server error"}, status_code=500)


# Starlette runs the last-added middleware first, so this list reads inside-out:
# body limit -> security headers -> proxy secret -> CORS -> dot files -> rate limit -> CSRF -> OAuth state -> app
app.add_middleware(
    SessionMiddleware,
    secret_key=config.SECRET_KEY,
    session_cookie=config.OAUTH_STATE_COOKIE_NAME,
    max_age=600,  # only holds the OAuth state/nonce between /google/login and the callback
    same_site="lax",
    https_only=config.COOKIE_SECURE,
)
app.add_middleware(CSRFOriginMiddleware)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(BlockDotFilesMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allow_headers=["Content-Type", "X-Grade-Categories", "X-Requested-With"],
    max_age=600,  # Cache preflight requests for 10 minutes
)
app.add_middleware(ProxySecretMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(BodySizeLimitMiddleware, max_bytes=config.MAX_BODY_BYTES)

app.include_router(grades_router, prefix="/api/grades", tags=["grades"])
app.include_router(auth_router, prefix="/api/auth", tags=["auth"])
app.include_router(users_router, prefix="/api/users", tags=["users"])


@app.get("/")
async def root():
    return {"message": "Grade Calculator API is running"}


@app.get("/api/test-cors")
async def test_cors():
    return {"message": "CORS is configured correctly"}
