"""Database backup and recovery utility for BayaanAI (SQLite & PostgreSQL)."""

from __future__ import annotations

import argparse
import os
import sqlite3
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[1]
DEFAULT_BACKUP_DIR = BASE_DIR / "backups"

sys.path.insert(0, str(BASE_DIR))
from app.config import get_settings  # noqa: E402


def _resolve_sqlite_path(database_url: str) -> Path:
    prefix = "sqlite:///"
    if not database_url.startswith(prefix):
        raise ValueError(f"Not a SQLite URL: {database_url}")
    raw_path = database_url[len(prefix) :]
    candidate = Path(raw_path)
    return candidate if candidate.is_absolute() else (BASE_DIR / candidate).resolve()


def backup_sqlite(db_path: Path, output_path: Path) -> Path:
    if not db_path.exists():
        raise FileNotFoundError(f"SQLite database not found: {db_path}")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(str(db_path)) as src, sqlite3.connect(str(output_path)) as dst:
        src.backup(dst)
    # Verify integrity of backup file
    with sqlite3.connect(str(output_path)) as check_conn:
        row = check_conn.execute("PRAGMA integrity_check;").fetchone()
        if not row or row[0].lower() != "ok":
            raise RuntimeError(f"Backup integrity check failed: {row}")
    return output_path


def restore_sqlite(backup_path: Path, db_path: Path) -> Path:
    if not backup_path.exists():
        raise FileNotFoundError(f"Backup file not found: {backup_path}")
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(str(backup_path)) as src, sqlite3.connect(str(db_path)) as dst:
        src.backup(dst)
    return db_path


def backup_postgres(database_url: str, output_path: Path) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    clean_url = database_url.replace("postgresql+psycopg://", "postgresql://", 1)
    cmd = ["pg_dump", "--no-owner", "--no-privileges", "-Fc", "-f", str(output_path), clean_url]
    subprocess.run(cmd, check=True)
    return output_path


def main() -> int:
    parser = argparse.ArgumentParser(description="BayaanAI database backup & restore helper")
    parser.add_argument("--action", choices=["backup", "restore"], default="backup")
    parser.add_argument("--output", type=Path, help="Output backup file path")
    parser.add_argument("--input", type=Path, help="Backup file path for restore")
    args = parser.parse_args()

    settings = get_settings()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")

    if settings.is_sqlite:
        db_path = _resolve_sqlite_path(settings.database_url)
        if args.action == "backup":
            target = args.output or (DEFAULT_BACKUP_DIR / f"bayaanai_{stamp}.db")
            saved = backup_sqlite(db_path, target)
            print(f"SQLite backup created and verified: {saved}")
            return 0
        if not args.input:
            print("--input is required when --action=restore", file=sys.stderr)
            return 2
        restored = restore_sqlite(args.input, db_path)
        print(f"SQLite database restored from {args.input} -> {restored}")
        return 0

    if args.action == "backup":
        target = args.output or (DEFAULT_BACKUP_DIR / f"bayaanai_{stamp}.dump")
        saved = backup_postgres(os.environ.get("DATABASE_URL", settings.database_url), target)
        print(f"PostgreSQL backup created: {saved}")
        return 0

    print("For PostgreSQL restore, run: pg_restore --clean --if-exists -d \"$DATABASE_URL\" <backup.dump>")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
