"""Apply every SQL file in supabase/migrations in order. Each file must be idempotent."""
from db import ROOT, connect

with connect() as conn:
    for f in sorted((ROOT / "supabase" / "migrations").glob("*.sql")):
        conn.execute(f.read_text())
        print("applied", f.name)
