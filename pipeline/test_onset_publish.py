"""ARC-103: both onset scripts write only with --publish. No database: connect() is patched, the writer is a mock.

Run: PYTHONPATH=pipeline python -m unittest pipeline.test_onset_publish   (or from pipeline/: python -m unittest test_onset_publish)
"""
from __future__ import annotations

import contextlib
import io
import os
import sys
import unittest
from unittest import mock

import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))
import forecast_heavy as fh  # noqa: E402
import forecast_onset as fo  # noqa: E402
import test_onset_repro as repro  # noqa: E402  (module import: its TestCases are not collected twice)

TODAY, cheap_candidates, made_up_frames = repro.TODAY, repro.cheap_candidates, repro.made_up_frames


def fake_connection():
    conn = mock.MagicMock()
    conn.__enter__.return_value = conn
    return conn


def sql_of(conn) -> list[str]:
    return [" ".join(str(c.args[0]).lower().split()) for c in conn.execute.call_args_list]


class OnsetScriptPublishesOnlyWhenAsked(unittest.TestCase):
    def setUp(self):
        self.frames = made_up_frames()

    def run_main(self, argv):
        conn = fake_connection()
        out = io.StringIO()
        with mock.patch.object(fo, "connect", return_value=conn) as connect, \
                mock.patch.object(fo, "load", return_value=self.frames), \
                mock.patch.object(fo, "publish", return_value=99) as writer, \
                contextlib.redirect_stdout(out):
            metrics = fo.main(argv)
        return conn, connect, writer, metrics, out.getvalue()

    def test_default_call_writes_nothing(self):
        conn, connect, writer, metrics, out = self.run_main(["--today", TODAY])
        writer.assert_not_called()
        self.assertEqual(connect.call_count, 1)
        self.assertEqual(sql_of(conn), ["set default_transaction_read_only = on"])  # read-only session, nothing else
        conn.cursor.assert_not_called()
        self.assertIn("Dry run: would publish one onset model_run as of 2026-12-03", out)
        self.assertIn("add --publish", out)
        self.assertEqual(metrics["test_cutoff"], "2026-10-22")

    def test_publish_reaches_the_writer(self):
        conn, connect, writer, metrics, out = self.run_main(["--publish", "--today", TODAY])
        writer.assert_called_once()
        args = writer.call_args.args
        self.assertIs(args[0], conn)
        self.assertEqual(str(args[1].date()), TODAY)
        self.assertIs(args[2], metrics)
        self.assertGreater(len(args[3]), 0)  # the forecasts it writes
        self.assertNotIn("set default_transaction_read_only = on", sql_of(conn))
        self.assertNotIn("Dry run", out)

    def test_writer_inserts_run_and_forecasts(self):
        """publish() itself, on a mock connection: one model_run insert, one batch of forecasts, one log line."""
        packs, short, sig = self.frames
        today = pd.Timestamp(TODAY)
        metrics, now, z = fo.compute(packs, short, sig, today)
        conn = fake_connection()
        conn.execute.return_value.fetchone.return_value = (123,)
        cur = mock.MagicMock()
        conn.cursor.return_value.__enter__.return_value = cur
        with mock.patch.object(fo, "log") as log:
            self.assertEqual(fo.publish(conn, today, metrics, now, z), 123)
        self.assertTrue(sql_of(conn)[0].startswith("insert into model_run"))
        rows = cur.executemany.call_args.args[1]
        self.assertEqual(len(rows), len(now))
        self.assertTrue(all(r[0] == 123 and r[2] == "onset" for r in rows))
        log.assert_called_once()

    def test_unknown_flag_is_an_error(self):
        with mock.patch.object(fo, "connect", side_effect=AssertionError("connected")), \
                contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as e:
            fo.main(["--dry-runn"])
        self.assertEqual(e.exception.code, 2)


class HeavyScriptPublishesOnlyWhenAsked(unittest.TestCase):
    ARGS = ["--today", TODAY, "--boot", "20", "--jobs", "1", "--no-headline"]

    def setUp(self):
        self.frames = made_up_frames()
        self.patches = [mock.patch.object(fh, "candidates", cheap_candidates), mock.patch.object(fh, "SEEDS", 2),
                        mock.patch.object(fh, "load", return_value=self.frames), mock.patch("builtins.print")]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()

    def test_plain_call_is_a_dry_run(self):
        """Before ARC-103 a call without --dry-run wrote a model_run."""
        conn = fake_connection()
        with mock.patch.object(fh, "connect", return_value=conn), \
                mock.patch.object(fh, "log", side_effect=AssertionError("logged")):
            fh.main(self.ARGS)
        self.assertEqual(sql_of(conn), ["set default_transaction_read_only = on"])
        conn.cursor.assert_not_called()

    def test_publish_reaches_the_writer(self):
        conn = fake_connection()
        conn.execute.return_value.fetchone.return_value = (124,)
        cur = mock.MagicMock()
        conn.cursor.return_value.__enter__.return_value = cur
        with mock.patch.object(fh, "connect", return_value=conn), mock.patch.object(fh, "log") as log:
            fh.main(["--publish", *self.ARGS])
        sql = sql_of(conn)
        self.assertNotIn("set default_transaction_read_only = on", sql)
        self.assertTrue(any(s.startswith("insert into model_run") for s in sql))
        cur.executemany.assert_called_once()
        log.assert_called_once()

    def test_publish_with_dry_run_is_refused(self):
        with mock.patch.object(fh, "connect", side_effect=AssertionError("connected")), \
                contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as e:
            fh.main(["--publish", "--dry-run", *self.ARGS])
        self.assertEqual(e.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
