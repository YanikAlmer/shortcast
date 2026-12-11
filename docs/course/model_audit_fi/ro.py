"""Read-only connection helper for the audit. Never prints the URL."""
import os, re, pathlib
def dsn():
    # SHORTCAST_ENV: path of the main checkout's .env (the worktree has none)
    env = pathlib.Path(os.environ.get("SHORTCAST_ENV", ".env")).read_text(encoding="utf-8")
    for key in ("DATABASE_URL", "SUPABASE_DB_URL"):
        m = re.search(rf"^{key}=(.+)$", env, re.M)
        if m:
            return m.group(1).strip().strip('"').strip("'")
    raise SystemExit("no db url")
def connect():
    import psycopg
    c = psycopg.connect(dsn(), prepare_threshold=None, connect_timeout=20,
                        options="-c default_transaction_read_only=on")
    # Every transaction starts with BEGIN READ ONLY. The startup option above is dropped by the Supabase pooler,
    # and a SET inside the first transaction left that transaction read-write and was undone by a rollback.
    c.read_only = True
    return c
