"""ARC-108: the backtest's command line. --help and an unknown flag must stop before run() writes backtest.json."""
import contextlib
import io
import unittest
from unittest import mock

from early_warning import backtest as B


class BacktestCommandLine(unittest.TestCase):
    def call(self, argv):
        with mock.patch.object(B, "run") as run, mock.patch.object(B, "prospective") as pro, \
                mock.patch.object(B, "prospective_plain") as plain:
            B.main(argv)
        return run, pro, plain

    def stops(self, argv):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(B, "run") as run, mock.patch.object(B, "prospective") as pro, \
                mock.patch.object(B, "prospective_plain") as plain, \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as e:
            B.main(argv)
        for f in (run, pro, plain):
            f.assert_not_called()
        return e.exception.code, out.getvalue(), err.getvalue()

    def test_help_prints_usage_and_runs_nothing(self):
        code, out, _ = self.stops(["--help"])
        self.assertEqual(code, 0)
        self.assertIn("usage: python -m early_warning.backtest", out)
        self.assertIn("--prospective-plain", out)

    def test_unknown_flag_is_an_error_and_runs_nothing(self):
        code, _, err = self.stops(["--layer3"])
        self.assertEqual(code, 2)
        self.assertIn("unrecognized arguments: --layer3", err)

    def test_no_flag_runs_the_backtest(self):
        run, pro, plain = self.call([])
        run.assert_called_once_with(quiet=False, layer="abroad")
        pro.assert_not_called()
        plain.assert_not_called()

    def test_quiet_and_layer2(self):
        run, _, _ = self.call(["--quiet", "--layer2"])
        run.assert_called_once_with(quiet=True, layer="structure")

    def test_prospective(self):
        run, pro, plain = self.call(["--prospective"])
        pro.assert_called_once_with()
        run.assert_not_called()
        plain.assert_not_called()

    def test_prospective_plain_wins_as_before(self):
        run, pro, plain = self.call(["--prospective", "--prospective-plain"])
        plain.assert_called_once_with()
        run.assert_not_called()
        pro.assert_not_called()


if __name__ == "__main__":
    unittest.main()
