"""The local rules service (rag/serve.py). rag.answer is a fake: no model, no database, no embedding model."""
import http.client
import io
import json
import threading
import time
import unittest

from rag import serve

GOOD = {"question": "Darf ich Teilmengen abgeben?", "lang": "de", "refused": False, "reason": "",
        "answer": "Ja. [Source 1]", "claims": [{"text": "Ja.", "source": 1, "quote": "x" * 30}],
        "sources": [{"n": 1, "title": "KVV", "doc_date": None}], "note": "Keine Rechtsberatung."}


class Service(unittest.TestCase):
    def start(self, answer):
        self.calls = []

        def recorded(q):
            self.calls.append(q)
            return answer(q)

        self.server = serve.make_server(0, recorded)
        self.server.RequestHandlerClass.log_message = lambda *a: None
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.port = self.server.server_address[1]

    def request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Content-Type": "application/json"} if body is not None else {}
        h.update(headers or {})
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
        conn.request(method, path, body=data, headers=h)
        res = conn.getresponse()
        out = res.status, json.loads(res.read().decode("utf-8"))
        conn.close()
        return out

    def test_binds_to_localhost_only(self):
        self.start(lambda q: GOOD)
        self.assertEqual(self.server.server_address[0], "127.0.0.1")

    def test_health(self):
        self.start(lambda q: GOOD)
        self.assertEqual(self.request("GET", "/health"), (200, {"ok": True}))

    def test_answer_returns_the_dict_and_passes_the_trimmed_question(self):
        self.start(lambda q: GOOD)
        status, body = self.request("POST", "/answer", {"question": "  Darf ich Teilmengen abgeben?  "})
        self.assertEqual(status, 200)
        self.assertEqual(body, GOOD)
        self.assertEqual(self.calls, ["Darf ich Teilmengen abgeben?"])

    def test_a_refusal_is_a_normal_answer(self):
        refusal = {**GOOD, "refused": True, "reason": "below_threshold", "answer": "Das steht nicht in meinen Quellen.", "claims": []}
        self.start(lambda q: refusal)
        self.assertEqual(self.request("POST", "/answer", {"question": "Wie wird das Wetter?"}), (200, refusal))

    def test_dates_and_other_objects_become_text(self):
        import datetime
        self.start(lambda q: {**GOOD, "sources": [{"n": 1, "doc_date": datetime.date(2025, 4, 29)}]})
        status, body = self.request("POST", "/answer", {"question": "Frage"})
        self.assertEqual((status, body["sources"][0]["doc_date"]), (200, "2025-04-29"))

    def test_question_too_long(self):
        self.start(lambda q: GOOD)
        status, body = self.request("POST", "/answer", {"question": "a" * (serve.MAX_QUESTION + 1)})
        self.assertEqual((status, body["error"]), (413, "question_too_long"))
        self.assertEqual(self.calls, [])

    def test_exactly_the_limit_passes(self):
        self.start(lambda q: GOOD)
        self.assertEqual(self.request("POST", "/answer", {"question": "a" * serve.MAX_QUESTION})[0], 200)

    def test_missing_or_empty_question(self):
        self.start(lambda q: GOOD)
        for body in ({}, {"question": "   "}, {"question": 3}, ["x"]):
            status, out = self.request("POST", "/answer", body)
            self.assertEqual((status, out["error"]), (400, "no_question"), body)
        self.assertEqual(self.calls, [])

    def test_bad_json(self):
        self.start(lambda q: GOOD)
        status, out = self.request("POST", "/answer", b"{not json")
        self.assertEqual((status, out["error"]), (400, "bad_json"))

    def test_body_too_large(self):
        self.start(lambda q: GOOD)
        status, out = self.request("POST", "/answer", b"x" * (serve.MAX_BODY + 1))
        self.assertEqual((status, out["error"]), (413, "too_large"))

    def test_only_json_is_accepted(self):
        self.start(lambda q: GOOD)
        status, out = self.request("POST", "/answer", b'{"question": "x"}', {"Content-Type": "text/plain"})
        self.assertEqual((status, out["error"]), (415, "json_only"))
        self.assertEqual(self.calls, [])

    def test_a_foreign_host_header_is_refused(self):
        self.start(lambda q: GOOD)
        status, out = self.request("POST", "/answer", {"question": "x"}, {"Host": "evil.example:8787"})
        self.assertEqual((status, out["error"]), (403, "forbidden_host"))
        self.assertEqual(self.request("GET", "/health", headers={"Host": "localhost:8787"})[0], 200)

    def test_unknown_path(self):
        self.start(lambda q: GOOD)
        self.assertEqual(self.request("GET", "/answer")[0], 404)
        self.assertEqual(self.request("POST", "/other", {"question": "x"})[0], 404)

    def test_a_failing_answer_is_a_json_error_without_the_exception_text(self):
        def boom(q):
            raise RuntimeError("connection to db.secret-host failed")
        self.start(boom)
        serve_log = io.StringIO()
        self.server.RequestHandlerClass = serve.make_handler(boom, threading.Lock(), log=serve_log)
        self.server.RequestHandlerClass.log_message = lambda *a: None
        status, out = self.request("POST", "/answer", {"question": "x"})
        self.assertEqual((status, out["error"]), (500, "answer_failed"))
        self.assertIn("RuntimeError", out["message"])
        self.assertNotIn("secret-host", out["message"])
        self.assertIn("secret-host", serve_log.getvalue())

    def test_answers_one_at_a_time_while_health_stays_up(self):
        running, peak = [0], [0]
        gate = threading.Event()

        def slow(q):
            running[0] += 1
            peak[0] = max(peak[0], running[0])
            gate.wait(5)
            time.sleep(0.05)
            running[0] -= 1
            return GOOD

        self.start(slow)
        results = []
        threads = [threading.Thread(target=lambda: results.append(self.request("POST", "/answer", {"question": "x"})))
                   for _ in range(2)]
        for t in threads:
            t.start()
        time.sleep(0.2)
        self.assertEqual(self.request("GET", "/health"), (200, {"ok": True}))
        gate.set()
        for t in threads:
            t.join(10)
        self.assertEqual([r[0] for r in results], [200, 200])
        self.assertEqual(peak[0], 1)


if __name__ == "__main__":
    unittest.main()
