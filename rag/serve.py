"""A small local HTTP service around rag.answer, for the app's rules question box (ARC-68).

    python -m rag.serve                  # http://127.0.0.1:8787, loads the embedding model first
    python -m rag.serve --port 8800
    make rules-serve

    POST /answer   {"question": "..."}   -> the dict rag.answer returns, as JSON
    GET  /health                          -> {"ok": true}

Standard library only. It binds to 127.0.0.1 and nowhere else, takes one answer at a time (a second request
waits for the first), and accepts a question of at most 500 characters. The web app reaches it through
RAG_SERVICE_URL (web/app/api/ch/rules/route.ts). Errors come back as JSON: {"error": code, "message": text}.

Two guards against a web page in the pharmacist's browser calling the service directly: the request must be
`application/json` (so a browser has to ask first, and the service never says yes), and the Host header must
name this machine (against DNS rebinding).
"""
from __future__ import annotations

import argparse
import json
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Callable

HOST = "127.0.0.1"
DEFAULT_PORT = 8787
MAX_QUESTION = 500          # characters, after trimming
MAX_BODY = 8 * 1024         # bytes; a 500-character question in JSON is far below this
WAIT_SECONDS = 45           # how long a request waits for the one before it before giving up with 503
LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]"}


def default_answer(question: str) -> dict:
    import rag
    return rag.answer(question)


def warm_up() -> None:
    """Load the embedding model now, so the first question does not wait for it."""
    from rag import embed
    embed.model()


def make_handler(answer: Callable[[str], dict], lock: threading.Lock, log=sys.stderr):
    class Handler(BaseHTTPRequestHandler):
        server_version = "rag-serve"
        sys_version = ""

        def log_message(self, fmt, *args):   # one line per request, without the question
            log.write(f"{time.strftime('%H:%M:%S')} {fmt % args}\n")

        def send_json(self, status: int, body: dict) -> None:
            data = json.dumps(body, ensure_ascii=False, default=str).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def fail(self, status: int, code: str, message: str) -> None:
            self.send_json(status, {"error": code, "message": message})

        def local_host(self) -> bool:
            host = (self.headers.get("Host") or "").strip().lower()
            name = host.rsplit(":", 1)[0] if not host.endswith("]") else host
            return name in LOCAL_HOSTS

        def do_GET(self):
            if not self.local_host():
                return self.fail(403, "forbidden_host", "Only requests to this machine are answered.")
            if self.path.split("?", 1)[0] == "/health":
                return self.send_json(200, {"ok": True})
            self.fail(404, "not_found", "Use POST /answer or GET /health.")

        def do_POST(self):
            if not self.local_host():
                return self.fail(403, "forbidden_host", "Only requests to this machine are answered.")
            if self.path.split("?", 1)[0] != "/answer":
                return self.fail(404, "not_found", "Use POST /answer or GET /health.")
            if (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower() != "application/json":
                return self.fail(415, "json_only", "Send the question as application/json.")
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = -1
            if length < 0 or length > MAX_BODY:
                return self.fail(413, "too_large", f"The body must be at most {MAX_BODY} bytes.")
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8") or "null")
            except (UnicodeDecodeError, json.JSONDecodeError):
                return self.fail(400, "bad_json", 'Send {"question": "..."} as JSON.')
            question = body.get("question") if isinstance(body, dict) else None
            if not isinstance(question, str) or not question.strip():
                return self.fail(400, "no_question", 'Send {"question": "..."} with a non-empty question.')
            question = question.strip()
            if len(question) > MAX_QUESTION:
                return self.fail(413, "question_too_long", f"The question must be at most {MAX_QUESTION} characters.")
            if not lock.acquire(timeout=WAIT_SECONDS):
                return self.fail(503, "busy", "Another question is being answered. Try again in a moment.")
            try:
                result = answer(question)
            except Exception as e:   # the database, the model or the claude command failed
                traceback.print_exc(file=log)
                return self.fail(500, "answer_failed", f"The answer failed ({type(e).__name__}). See the service's log.")
            finally:
                lock.release()
            if not isinstance(result, dict):
                return self.fail(500, "answer_failed", "The answer was not a dict.")
            self.send_json(200, result)

    return Handler


def make_server(port: int = DEFAULT_PORT, answer: Callable[[str], dict] = default_answer) -> ThreadingHTTPServer:
    """A server on 127.0.0.1:port (0 picks a free port). Threads keep /health answering during an answer;
    the lock keeps answers to one at a time."""
    server = ThreadingHTTPServer((HOST, port), make_handler(answer, threading.Lock()))
    server.daemon_threads = True
    return server


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--no-warm", action="store_true", help="do not load the embedding model before serving")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if not args.no_warm:
        print("Loading the embedding model ...", flush=True)
        warm_up()
    server = make_server(args.port)
    print(f"Rules assistant on http://{HOST}:{server.server_address[1]}  (POST /answer, GET /health). "
          f"Set RAG_SERVICE_URL=http://{HOST}:{server.server_address[1]} for the web app. Ctrl+C stops it.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
