"""Shared database connection for the pipeline scripts."""
import os
from pathlib import Path

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")


def connect() -> psycopg.Connection:
    return psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=15)


def log(conn: psycopg.Connection, source: str, message: str, data: dict | None = None) -> None:
    from psycopg.types.json import Jsonb
    conn.execute("insert into event_log (source, message, data) values (%s, %s, %s)",
                 (source, message, Jsonb(data) if data else None))
