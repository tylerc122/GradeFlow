"""
Controls authentication routes.
"""
import logging
import time
from typing import Optional
from urllib.parse import parse_qs, quote

from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr
from sqlalchemy import func
from sqlalchemy.orm import Session
from starlette.responses import JSONResponse, RedirectResponse

from .. import config
from ..auth.session_manager import session_manager, client_ip, BCRYPT_MAX_BYTES
from ..database.database import get_db
from ..database.models import User
from ..utils.timezone_utils import clean_timezone

log = logging.getLogger("gradeflow.auth")

router = APIRouter()

oauth = OAuth()

GOOGLE_ENABLED = bool(config.GOOGLE_CLIENT_ID and config.GOOGLE_CLIENT_SECRET and config.GOOGLE_REDIRECT_URI)
if GOOGLE_ENABLED:
    oauth.register(
        name="google",
        client_id=config.GOOGLE_CLIENT_ID,
        client_secret=config.GOOGLE_CLIENT_SECRET,
        server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
        client_kwargs={"scope": "openid email profile", "timeout": 10},
    )

MIN_PASSWORD_LEN = 8
MAX_NAME_LEN = 100
MAX_EMAIL_LEN = 254
LOGIN_FAIL_WINDOW = 15 * 60
GOOGLE_ONLY_DETAIL = "This account signs in with Google. Use Continue with Google instead."


def normalize_email(email: str) -> str:
    return email.strip().lower()


def find_user_by_email(db: Session, email: str) -> Optional[User]:
    return db.query(User).filter(func.lower(User.email) == normalize_email(email)).first()


class UserCreate(BaseModel):
    email: EmailStr
    password: str
    name: str
    timezone: Optional[str] = "UTC"  # Accept timezone during registration

class UserLogin(BaseModel):
    email: EmailStr
    password: str
    timezone: Optional[str] = None  # Accept timezone during login


def _user_payload(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "timezone": user.timezone,
    }


@router.post("/register")
def register(
    user_data: UserCreate,
    request: Request,
    response: Response,
    db: Session = Depends(get_db)
):
    session_manager.rate_limiter.limit_request(
        request, max_requests=config.RATE_LIMIT_REGISTER, period=3600, bucket="register"
    )

    name = user_data.name.strip()
    if not name or len(name) > MAX_NAME_LEN:
        raise HTTPException(status_code=400, detail=f"Name must be 1 to {MAX_NAME_LEN} characters")
    if len(user_data.email) > MAX_EMAIL_LEN:
        raise HTTPException(status_code=400, detail="Email is too long")
    if len(user_data.password) < MIN_PASSWORD_LEN:
        raise HTTPException(status_code=400, detail=f"Password must be at least {MIN_PASSWORD_LEN} characters")
    if len(user_data.password.encode("utf-8")) > BCRYPT_MAX_BYTES:
        raise HTTPException(status_code=400, detail="Password is too long (72 bytes max)")

    # Check if user exists (emails are compared and stored lowercase)
    email = normalize_email(user_data.email)
    if find_user_by_email(db, email):
        raise HTTPException(status_code=400, detail="Email already registered")

    db_user = User(
        email=email,
        name=name,
        hashed_password=session_manager.hash_password(user_data.password),
        timezone=clean_timezone(user_data.timezone),
    )
    db.add(db_user)
    db.commit()
    db.refresh(db_user)

    session_manager.create_session(db_user.id, response, db)
    return _user_payload(db_user)

@router.post("/login")
def login(
    user_data: UserLogin,
    response: Response,
    request: Request,
    db: Session = Depends(get_db)
):
    limiter = session_manager.rate_limiter
    limiter.limit_request(request, max_requests=config.RATE_LIMIT_LOGIN, period=60, bucket="login")

    ip = client_ip(request)
    email = normalize_email(user_data.email)
    pair_key = f"loginfail:{email}|{ip}"      # hard lock, only ever this IP's own failures
    account_key = f"loginfail-any:{email}"    # every IP's failures, only slows things down
    if limiter.count(pair_key, LOGIN_FAIL_WINDOW) >= config.RATE_LIMIT_LOGIN_FAILS_PER_EMAIL_IP:
        raise HTTPException(
            status_code=429,
            detail="Too many failed attempts, try again in a few minutes",
            headers={"Retry-After": str(LOGIN_FAIL_WINDOW)},
        )

    user = find_user_by_email(db, email)
    if user and limiter.count(account_key, LOGIN_FAIL_WINDOW) >= config.LOGIN_SLOWDOWN_AFTER_FAILS:
        # lots of failures on this account from all over: slow every attempt down, never lock
        time.sleep(config.LOGIN_SLOWDOWN_SECONDS)

    # always one bcrypt check, so a missing account or a Google-only one takes the same time
    ok = session_manager.verify_password(user_data.password, user.hashed_password if user else None)
    if user and not user.hashed_password and user.is_active is not False:
        # "code" lets the login page point at the Google button instead of a generic error
        return JSONResponse({"detail": GOOGLE_ONLY_DETAIL, "code": "google_only"}, status_code=401)
    if not user or not ok or user.is_active is False:
        if user:
            # counters only exist for real accounts, so made-up emails can't fill the limiter
            limiter.record(pair_key, LOGIN_FAIL_WINDOW, cap=config.RATE_LIMIT_LOGIN_FAILS_PER_EMAIL_IP)
            limiter.record(account_key, LOGIN_FAIL_WINDOW, cap=config.LOGIN_SLOWDOWN_AFTER_FAILS)
        log.info("failed login from %s", ip)
        raise HTTPException(status_code=401, detail="Invalid email or password")

    limiter.reset(pair_key)

    if user_data.timezone:
        tz = clean_timezone(user_data.timezone, default=user.timezone or "UTC")
        if tz != user.timezone:
            user.timezone = tz
            db.commit()

    session_manager.create_session(user.id, response, db)
    return _user_payload(user)

@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    session_manager.end_session(request, response, db)
    return {"message": "Logged out successfully"}

@router.get("/me")
def get_current_user(
    db: Session = Depends(get_db),
    user_id: int = Depends(session_manager.require_auth)
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "profile_picture": user.profile_picture,
        "timezone": user.timezone
    }

async def _start_google(request: Request, timezone: Optional[str]):
    if not GOOGLE_ENABLED:
        raise HTTPException(status_code=503, detail="Google sign-in isn't available right now")
    session_manager.rate_limiter.limit_request(request, max_requests=30, period=60, bucket="oauth")

    # carried to the callback in the signed, short-lived OAuth state cookie. The timezone is only
    # ever used for a brand new account (or one that never set one), see link_google_user
    request.session.clear()
    request.session["timezone"] = clean_timezone(timezone)

    # authlib stores state + nonce in request.session and checks them on the callback
    return await oauth.google.authorize_redirect(request, config.GOOGLE_REDIRECT_URI)


@router.get("/google/login")
async def google_login(request: Request):
    """
    Start Google sign-in with a plain link. Any site can send a browser here, so the callback never
    swaps an existing session for a different account and never changes an existing account's
    timezone. POST /google/login is the CSRF-checked way to start it.
    """
    return await _start_google(request, request.query_params.get("timezone"))


@router.post("/google/login")
async def google_login_post(request: Request):
    """
    Start Google sign-in from a form POST on our own site (the CSRF middleware checks Origin).
    Body: application/x-www-form-urlencoded with an optional timezone field.
    """
    timezone = request.query_params.get("timezone")
    if "application/x-www-form-urlencoded" in request.headers.get("content-type", ""):
        body = (await request.body())[:2048].decode("utf-8", "replace")
        timezone = (parse_qs(body).get("timezone") or [timezone])[0]
    redirect = await _start_google(request, timezone)
    redirect.status_code = 303  # the browser follows with a GET to Google
    return redirect

def _frontend_redirect(path: str) -> RedirectResponse:
    # FRONTEND_URL comes from config only, path is a validated local path
    return RedirectResponse(url=f"{config.FRONTEND_URL}{path}", status_code=302)

def link_google_user(db: Session, google_id: str, email: str, name: Optional[str],
                     picture: Optional[str], timezone: str) -> Optional[User]:
    """
    The user a verified Google sign-in belongs to, creating or linking as needed (and committing).
    None means refuse the sign-in: the email's account is already linked to a different Google account.
    """
    user = db.query(User).filter(User.google_id == google_id).first()
    if user:
        # the timezone came from a GET any site can trigger, so it only fills one that was never set
        if timezone != "UTC" and (not user.timezone or user.timezone == "UTC"):
            user.timezone = timezone
            db.commit()
        return user

    user = find_user_by_email(db, email)
    if user and user.google_id:
        # already linked to another Google account (a different sub): never relink it
        log.warning("google oauth: user %s is linked to a different google account, refusing", user.id)
        return None
    if user:
        # link Google to the existing account with the same (Google-verified) email.
        # Password signups never verified the address, so whoever registered it first
        # may not be its owner: Google just proved ownership, so drop the old password
        # and sign out every existing session. From now on it's a Google sign-in account.
        session_manager.end_all_sessions(user.id, db)
        user.hashed_password = None
        user.google_id = google_id
        # the name was typed by whoever registered first, Google's is the owner's
        if name:
            user.name = name
        user.profile_picture = picture
        if not user.timezone or user.timezone == "UTC":
            user.timezone = timezone
    else:
        user = User(email=email, name=name, google_id=google_id, profile_picture=picture, timezone=timezone)
        db.add(user)
    db.commit()
    db.refresh(user)
    return user


@router.get("/google/callback")
async def google_callback(
    request: Request,
    db: Session = Depends(get_db)
):
    """Handle Google OAuth callback and create or login user"""
    if not GOOGLE_ENABLED:
        return _frontend_redirect(config.FRONTEND_ERROR_PATH)
    session_manager.rate_limiter.limit_request(request, max_requests=30, period=60, bucket="oauth")

    timezone = clean_timezone(request.session.get("timezone"))
    try:
        # validates the state param against the cookie and the ID token (incl. nonce)
        token = await oauth.google.authorize_access_token(request)
    except Exception as e:
        log.warning("google oauth failed: %s", type(e).__name__)
        request.session.clear()
        return _frontend_redirect(config.FRONTEND_ERROR_PATH)

    request.session.clear()
    user_info = token.get("userinfo") or {}
    google_id = user_info.get("sub")
    email = normalize_email(user_info.get("email") or "")
    if not google_id or not email or user_info.get("email_verified") is not True or len(email) > MAX_EMAIL_LEN:
        log.warning("google oauth: missing or unverified email")
        return _frontend_redirect(config.FRONTEND_ERROR_PATH)

    name = (user_info.get("name") or "")[:MAX_NAME_LEN] or None
    picture = user_info.get("picture")
    if picture and (not picture.startswith("https://") or len(picture) > 2048):
        picture = None

    # already signed in here as someone else: a cross-site link to /google/login must not quietly
    # switch the browser to another account, so keep the current session and refuse
    current_id = session_manager.get_user_id(request, db)
    if current_id is not None:
        current = db.query(User).filter(User.id == current_id).first()
        if current is None or current.google_id != google_id:
            log.info("google oauth: browser already signed in as another user, keeping that session")
            return _frontend_redirect(config.FRONTEND_ERROR_PATH)

    try:
        user = link_google_user(db, google_id, email, name, picture, timezone)
        if user is None:
            return _frontend_redirect(config.FRONTEND_ERROR_PATH)

        if user.is_active is False:
            return _frontend_redirect(config.FRONTEND_ERROR_PATH)

        redirect = _frontend_redirect(
            f"{config.FRONTEND_SUCCESS_PATH}?timezone_updated={quote(user.timezone or 'UTC', safe='/')}"
        )
        session_manager.create_session(user.id, redirect, db)
        return redirect
    except Exception:
        db.rollback()
        log.exception("google oauth: failed to sign in user")
        return _frontend_redirect(config.FRONTEND_ERROR_PATH)
