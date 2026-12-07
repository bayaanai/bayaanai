"""Idempotent pre-start Alembic migration runner for SQLite and Neon PostgreSQL."""

from __future__ import annotations

import logging
import sys
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect

BASE_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE_DIR))

from app.database import engine  # noqa: E402

logger = logging.getLogger("bayaanai.migrate")


def run_startup_migrations() -> str:
    cfg = Config(str(BASE_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BASE_DIR / "alembic"))

    insp = inspect(engine)
    tables = set(insp.get_table_names())

    if "users" in tables and "alembic_version" not in tables:
        logger.info("Existing schema detected without alembic_version; stamping head.")
        command.stamp(cfg, "head")
        return "stamped_head"

    command.upgrade(cfg, "head")
    return "upgraded_head"


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
    result = run_startup_migrations()
    print(f"Database migration status: {result}")
