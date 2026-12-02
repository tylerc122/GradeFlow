"""
The database engine, sessions, and the write helper every route uses.
"""
import logging
from contextlib import contextmanager

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, declarative_base, sessionmaker

from ..config import DATABASE_URL

log = logging.getLogger("gradeflow.db")

if DATABASE_URL.startswith("sqlite"):
    engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
else:
    engine = create_engine(
        DATABASE_URL,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=5,
        # cap any single query so a bad request can't hold a connection forever
        connect_args={"options": "-c statement_timeout=15000"},
    )

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db():
    """Request dependency: one session per request, always closed."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@contextmanager
def writing(db: Session, detail: str, what: str, *args):
    """
    Wraps a write (the block commits itself). Any failure rolls back, logs `what % args` with the
    traceback, and answers 500 with `detail`, never the exception's own text.
    """
    try:
        yield
    except Exception:
        db.rollback()
        log.exception(what, *args)
        raise HTTPException(status_code=500, detail=detail)
