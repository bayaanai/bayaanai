"""Authentication and account management routes."""

from __future__ import annotations

from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.config import get_settings
from app.database import get_db
from app.models import ActivityLog, UploadedFile, User
from app.rate_limit import enforce_rate_limit
from app.services.storage import delete_stored_media
from app.schemas import (
    AuthResponse,
    LoginRequest,
    PasswordChangeRequest,
    ProfileUpdateRequest,
    SignupRequest,
    UserOut,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])
_auth_limiter = enforce_rate_limit("auth", lambda: get_settings().rate_limit_auth_per_min, 60)


def _user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        role=user.role,
        default_transcription_language=user.default_transcription_language,
        default_summary_language=user.default_summary_language,
        created_at=user.created_at,
    )


@router.post(
    "/signup",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(_auth_limiter)],
)
def signup(body: SignupRequest, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    existing = db.scalar(select(User).where(User.email == email))
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    user = User(
        full_name=body.full_name.strip(),
        email=email,
        password_hash=hash_password(body.password),
    )
    db.add(user)
    db.flush()
    db.add(
        ActivityLog(
            user_id=user.id,
            action="account_created",
            details=f"Workspace initialized for {user.email}",
        )
    )
    db.commit()
    db.refresh(user)

    token = create_access_token(user.id, user.email)
    return AuthResponse(access_token=token, user=_user_out(user))


@router.post(
    "/login",
    response_model=AuthResponse,
    dependencies=[Depends(_auth_limiter)],
)
def login(body: LoginRequest, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    token = create_access_token(user.id, user.email)
    return AuthResponse(access_token=token, user=_user_out(user))


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return _user_out(current_user)


@router.patch("/profile", response_model=UserOut)
def update_profile(
    body: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user.full_name = body.full_name.strip()
    current_user.default_transcription_language = body.default_transcription_language.strip()
    current_user.default_summary_language = body.default_summary_language.strip()
    db.add(
        ActivityLog(
            user_id=current_user.id,
            action="profile_updated",
            details="Updated account profile and language preferences.",
        )
    )
    db.commit()
    db.refresh(current_user)
    return _user_out(current_user)


@router.post("/change-password")
def change_password(
    body: PasswordChangeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(body.current_password, current_user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect.")
    current_user.password_hash = hash_password(body.new_password)
    db.add(
        ActivityLog(
            user_id=current_user.id,
            action="password_changed",
            details="Account password updated.",
        )
    )
    db.commit()
    return {"updated": True, "message": "Password changed successfully."}


@router.delete("/account")
async def delete_account(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    files = db.scalars(select(UploadedFile).where(UploadedFile.user_id == current_user.id)).all()
    for f in files:
        await delete_stored_media(f.storage_path, settings)
    db.delete(current_user)
    db.commit()
    return {"deleted": True}
