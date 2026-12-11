"""Where things live. The worktree has no data/ or .env: both come from the main checkout."""
from __future__ import annotations

import os
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent


def main_checkout() -> Path:
    """The main checkout (the one that holds .env, .venv and data/), also when run from a git worktree."""
    if os.environ.get("EVALS_MAIN_CHECKOUT"):
        return Path(os.environ["EVALS_MAIN_CHECKOUT"])
    try:
        common = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=REPO,
                                capture_output=True, text=True, check=True).stdout.strip()
        return Path(common).parent
    except (OSError, subprocess.CalledProcessError):
        return REPO


MAIN = main_checkout()
DATA = MAIN / "data"
OUT = DATA / "evals"
ENV_FILE = MAIN / ".env"


def load_env() -> None:
    """Load the main checkout's .env into os.environ without overriding what is set. Values are never printed."""
    try:
        from dotenv import load_dotenv
    except ImportError:  # pragma: no cover
        return
    load_dotenv(ENV_FILE, override=False)
    # The course work runs on its own key; the hackathon key is empty in the main checkout's .env.
    if not os.environ.get("ANTHROPIC_API_KEY") and os.environ.get("ANTHROPIC_API_KEY_COURSE"):
        os.environ["ANTHROPIC_API_KEY"] = os.environ["ANTHROPIC_API_KEY_COURSE"]
