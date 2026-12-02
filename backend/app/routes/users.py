"""
User routes: profile, timezone, deleting the account.
"""
import logging

from fastapi import APIRouter, Body, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..auth.session_manager import session_manager
from ..database.database import get_db, writing
from ..database.models import Category, SavedCalculation, User
from ..utils.timezone_utils import is_valid_timezone

log = logging.getLogger("gradeflow.users")

router = APIRouter()


class DeleteAccountFeedback(BaseModel):
    feedback: str | None = None


def user_or_404(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


def profile_payload(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "profile_picture": user.profile_picture,
        "timezone": user.timezone
    }


@router.get("/me")
def get_current_user(
    user_id: int = Depends(session_manager.require_auth),
    db: Session = Depends(get_db)
):
    return profile_payload(user_or_404(db, user_id))


@router.put("/timezone")
def update_timezone(
    timezone: str = Body(..., embed=True),
    user_id: int = Depends(session_manager.require_auth),
    db: Session = Depends(get_db)
):
    """Update the user's timezone preference"""
    if not is_valid_timezone(timezone):
        raise HTTPException(status_code=400, detail="Unknown timezone")

    user = user_or_404(db, user_id)
    with writing(db, "Failed to update timezone", "failed to update timezone for user %s", user_id):
        user.timezone = timezone
        db.commit()
    return {"message": "Timezone updated successfully", "timezone": timezone}

@router.delete("/me")
def delete_account(
    response: Response,
    feedback_data: DeleteAccountFeedback | None = None,
    user_id: int = Depends(session_manager.require_auth),
    db: Session = Depends(get_db)
):
    """Deletes the user account and all associated data."""
    user = user_or_404(db, user_id)
    if feedback_data and feedback_data.feedback:
        # no email in the log, just the id and what they wrote
        log.info("user %s deleted their account, feedback: %r", user_id, feedback_data.feedback[:1000])

    with writing(db, "Failed to delete account", "failed to delete account for user %s", user_id):
        calc_ids = db.query(SavedCalculation.id).filter(SavedCalculation.user_id == user_id)
        db.query(Category).filter(Category.calculation_id.in_(calc_ids)).delete(synchronize_session=False)
        db.query(SavedCalculation).filter(SavedCalculation.user_id == user_id).delete(synchronize_session=False)
        session_manager.end_all_sessions(user_id, db)
        db.delete(user)
        db.commit()
    session_manager.clear_cookie(response)
    return {"message": "Account deleted successfully"}
