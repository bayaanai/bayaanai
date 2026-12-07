"""Database engine and session management supporting SQLite and PostgreSQL."""

from __future__ import annotations

from collections.abc import Generator
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""


def _build_engine():
    settings = get_settings()
    connect_args = {}
    engine_kwargs: dict = {
        "pool_pre_ping": True,
        "future": True,
    }
    if settings.is_sqlite:
        connect_args = {"check_same_thread": False}
    else:
        # Recycle pooled Neon connections cleanly before 5-min idle scale-to-zero suspend
        engine_kwargs.update({"pool_recycle": 240, "pool_size": 5, "max_overflow": 5})
    engine = create_engine(
        settings.database_url,
        connect_args=connect_args,
        **engine_kwargs,
    )
    if settings.is_sqlite:
        @event.listens_for(engine, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.close()
    return engine


engine = _build_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a scoped database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create all database tables if they do not yet exist."""
    from app import models  # noqa: F401
    Base.metadata.create_all(bind=engine)
