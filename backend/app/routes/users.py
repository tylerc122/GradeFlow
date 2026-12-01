"""
Controls user routes.
"""
import logging
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..auth.session_manager import session_manager
from ..database.database import get_db
from ..database.models import Category, SavedCalculation, User
from ..utils.timezone_utils import is_valid_timezone

log = logging.getLogger("gradeflow.users")

router = APIRouter()

class DeleteAccountFeedback(BaseModel):
    feedback: Optional[str] = None

@router.get("/me")
def get_current_user(
    user_id: int = Depends(session_manager.require_auth),
    db: Session = Depends(get_db)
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

@router.put("/timezone")
def update_timezone(
    timezone: str = Body(..., embed=True),
    user_id: int = Depends(session_manager.require_auth),
    db: Session = Depends(get_db)
):
    """Update the user's timezone preference"""
    if not is_valid_timezone(timezone):
        raise HTTPException(status_code=400, detail="Unknown timezone")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    try:
        user.timezone = timezone
        db.commit()
    except Exception:
        db.rollback()
        log.exception("failed to update timezone for user %s", user_id)
        raise HTTPException(status_code=500, detail="Failed to update timezone")

    return {"message": "Timezone updated successfully", "timezone": timezone}

@router.delete("/me")
def delete_account(
    request: Request,
    response: Response,
    feedback_data: Optional[DeleteAccountFeedback] = None,
    user_id: int = Depends(session_manager.require_auth),
    db: Session = Depends(get_db)
):
    """Deletes the user account and all associated data."""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    try:
        if feedback_data and feedback_data.feedback:
            # no email in the log, just the id and what they wrote
            log.info("user %s deleted their account, feedback: %r", user_id, feedback_data.feedback[:1000])

        calc_ids = db.query(SavedCalculation.id).filter(SavedCalculation.user_id == user_id)
        db.query(Category).filter(Category.calculation_id.in_(calc_ids)).delete(synchronize_session=False)
        db.query(SavedCalculation).filter(SavedCalculation.user_id == user_id).delete(synchronize_session=False)
        session_manager.end_all_sessions(user_id, db)
        db.delete(user)
        db.commit()
    except Exception:
        db.rollback()
        log.exception("failed to delete account for user %s", user_id)
        raise HTTPException(status_code=500, detail="Failed to delete account")

    session_manager.clear_cookie(response)
    return {"message": "Account deleted successfully"}
