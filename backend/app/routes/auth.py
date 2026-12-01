"""
Controls authentication routes.
"""
import logging
from typing import Optional
from urllib.parse import quote

from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr
from sqlalchemy.orm import Session
from starlette.responses import RedirectResponse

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

    # Check if user exists
    if db.query(User).filter(User.email == user_data.email).first():
        raise HTTPException(status_code=400, detail="Email already registered")

    db_user = User(
        email=user_data.email,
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
    # per-IP limit, plus a per-account limit on failures (all site traffic may come
    # through a handful of Vercel IPs, so the per-account one is what stops guessing)
    session_manager.rate_limiter.limit_request(
        request, max_requests=config.RATE_LIMIT_LOGIN, period=60, bucket="login"
    )
    email_key = f"loginfail:{user_data.email.lower()}"
    if session_manager.rate_limiter.count(email_key, LOGIN_FAIL_WINDOW) >= config.RATE_LIMIT_LOGIN_FAILS_PER_EMAIL:
        raise HTTPException(status_code=429, detail="Too many failed attempts, try again in a few minutes")

    user = db.query(User).filter(User.email == user_data.email).first()
    ok = session_manager.verify_password(user_data.password, user.hashed_password if user else None)
    if not user or not ok or user.is_active is False:
        session_manager.rate_limiter.hit(email_key, 10**6, LOGIN_FAIL_WINDOW)
        log.info("failed login from %s", client_ip(request))
        raise HTTPException(status_code=401, detail="Invalid email or password")

    session_manager.rate_limiter.reset(email_key)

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

@router.get("/google/login")
async def google_login(request: Request):
    """Initiate Google OAuth login flow"""
    if not GOOGLE_ENABLED:
        raise HTTPException(status_code=503, detail="Google sign-in isn't available right now")
    session_manager.rate_limiter.limit_request(request, max_requests=30, period=60, bucket="oauth")

    # carried to the callback in the signed, short-lived OAuth state cookie
    request.session.clear()
    request.session["timezone"] = clean_timezone(request.query_params.get("timezone"))

    # authlib stores state + nonce in request.session and checks them on the callback
    return await oauth.google.authorize_redirect(request, config.GOOGLE_REDIRECT_URI)

def _frontend_redirect(path: str) -> RedirectResponse:
    # FRONTEND_URL comes from config only, path is a validated local path
    return RedirectResponse(url=f"{config.FRONTEND_URL}{path}", status_code=302)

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
    email = user_info.get("email")
    if not google_id or not email or user_info.get("email_verified") is not True or len(email) > MAX_EMAIL_LEN:
        log.warning("google oauth: missing or unverified email")
        return _frontend_redirect(config.FRONTEND_ERROR_PATH)

    name = (user_info.get("name") or "")[:MAX_NAME_LEN] or None
    picture = user_info.get("picture")
    if picture and (not picture.startswith("https://") or len(picture) > 2048):
        picture = None

    try:
        user = db.query(User).filter(User.google_id == google_id).first()
        if not user:
            user = db.query(User).filter(User.email == email).first()
            if user:
                # link Google to the existing account with the same (Google-verified) email.
                # There's no email verification on password signups, so someone could have
                # registered this address first: sign out every existing session when we link.
                session_manager.end_all_sessions(user.id, db)
                user.google_id = google_id
                user.profile_picture = picture
                if not user.timezone or user.timezone == "UTC":
                    user.timezone = timezone
            else:
                user = User(
                    email=email,
                    name=name,
                    google_id=google_id,
                    profile_picture=picture,
                    timezone=timezone,
                )
                db.add(user)
            db.commit()
            db.refresh(user)
        elif timezone != "UTC" and user.timezone != timezone:
            user.timezone = timezone
            db.commit()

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
