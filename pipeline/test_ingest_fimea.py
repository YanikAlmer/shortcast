"""ARC-120: Fimea ingest. Old article numbers, refusal of a short or empty file, one transaction, onset --jobs default.

The pure tests need nothing. The database tests run only against the local throwaway stack (TEST_DATABASE_URL on
127.0.0.1:55322, from the main checkout's .env.test.local), each in its own schema that is dropped afterwards, so the
shared tables are never touched. They never run against the team database.

Run: python -m unittest pipeline/test_ingest_fimea.py
"""
from __future__ import annotations

import datetime as dt
import io
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ingest_fimea as ing  # noqa: E402

DAY1, DAY2 = dt.date(2026, 12, 8), dt.date(2026, 12, 9)
HEADER = '"VNR";"Voimassa";"SaatavuushairioAlkupaiva";"SaatavuushairioLoppupaiva";"Ilmoituspaiva";"Muokkauspaiva";"Yritys"'

# (product, pack_no, VNR, old VNRs, on market, register shortage flag). Estradot is the 8 Dec case: two old numbers,
# Fimea's file uses the second. 100001 is an old number that is now another pack's VNR; 777777 is listed by two packs.
PACKS = [
    ("REL15772", 28152, "421130", ("005650", "522103"), True, True),
    ("RELA", 1, "100001", (), True, False),
    ("RELA", 2, "100002", ("100001",), True, False),
    ("RELB", 1, "200001", ("777777",), True, False),
    ("RELB", 2, "200002", ("777777",), True, False),
    ("RELC", 1, None, ("999999",), False, False),
]
FILLER = [f"3000{i:02d}" for i in range(20)]  # shortages of packs outside the fixture register


def register_xml(packs=PACKS, run_date="2026-12-08", batch="2026-50") -> str:
    parts = [f"<Versiotiedot><Ajopvm>{run_date}</Ajopvm><Aineistoera>{batch}</Aineistoera></Versiotiedot>"] if run_date else []
    parts.append('<Laakeaine id="RES15244"><VaikuttavaAine><Aine id="1" value="ESTRADIOL" /><Maara>100</Maara>'
                 '<Maarayksikko value="mikrog" /></VaikuttavaAine></Laakeaine>')
    for pid in sorted({p[0] for p in packs}):
        parts.append(f'<Laakevalmiste id="{pid}"><Kauppanimi>{pid}</Kauppanimi><HUM>1</HUM><VET>0</VET>'
                     f'<Myyntilupa><Haltija>Sandoz A/S</Haltija></Myyntilupa></Laakevalmiste>')
    for pid, no, vnr, old, market, short in packs:
        parts.append(
            f'<Pakkaus Laakevalmiste-ref="{pid}"><Pakkaustunnus>{no}</Pakkaustunnus>'
            + (f"<VNR-numero>{vnr}</VNR-numero>" if vnr else "")
            + "".join(f"<VanhaVNR>{o}</VanhaVNR>" for o in old)
            + "<Pakkauskokoteksti>24</Pakkauskokoteksti><Pakkauskoko>24</Pakkauskoko>"
            + f"<SaatavuushairioTiedot><Saatavuushairio>{int(short)}</Saatavuushairio></SaatavuushairioTiedot>"
            + f"<Kaupanolo><Kaupan>{int(market)}</Kaupan></Kaupanolo>"
            + '<Pakkaus_Laakeaine Laakeaine-ref="RES15244" /></Pakkaus>')
    return "<Perusrekisteri>\n" + "\n".join(parts) + "\n</Perusrekisteri>\n"


def shortage_txt(vnrs, inactive=(), header=HEADER) -> str:
    lines = [header] + [f'"{v}";"{"E" if v in inactive else "K"}";"2026-05-04";"2026-12-23";"2026-05-04";"2026-10-06";"Sandoz A/S"'
                        for v in vnrs]
    return "\n".join(lines) + "\n"


def folder(root: Path, day: dt.date, register: str, shortages: str) -> Path:
    f = root / day.isoformat()
    f.mkdir()
    (f / "Perusrekisteri.xml").write_text(register, encoding="utf-8")
    (f / "Saatavuushairiot.txt").write_text(shortages, encoding="utf-8")
    return f


class Tmp(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()


class OldNumbers(Tmp):
    def packs(self):
        (self.root / "r.xml").write_text(register_xml(), encoding="utf-8")
        return ing.keep_one_per_vnr(ing.parse_register(self.root / "r.xml")[5])

    def test_every_vanhavnr_is_kept(self):
        """Before ARC-120 findtext kept only 005650, the number Fimea no longer uses."""
        estradot = next(p for p in self.packs() if p[2] == "421130")
        self.assertEqual(estradot[3], "005650,522103")

    def test_map_from_old_to_current(self):
        vnr_map, ambiguous = ing.old_vnr_map(self.packs())
        self.assertEqual(vnr_map, {"005650": "421130", "522103": "421130"})
        self.assertNotIn("100001", vnr_map)  # a current VNR is never remapped
        self.assertNotIn("777777", vnr_map)  # two packs claim it: left as filed
        self.assertNotIn("999999", vnr_map)  # its pack has no VNR to move to
        self.assertEqual(ambiguous, 1)

    def test_row_on_the_second_old_number_moves_to_the_pack(self):
        path = self.root / "s.txt"
        path.write_text(shortage_txt(["522103", "100001", "777777"]), encoding="utf-8")
        rows, remapped = ing.read_shortages(path, DAY2, ing.old_vnr_map(self.packs())[0])
        self.assertEqual([r[1] for r in rows], ["421130", "100001", "777777"])
        self.assertEqual(remapped, 1)

    def test_the_packs_own_row_wins(self):
        """In 13 of the 35 stored files the file listed a pack under its current and an old number."""
        path = self.root / "s.txt"
        path.write_text(shortage_txt(["522103", "421130", "005650"], inactive={"522103"}), encoding="utf-8")
        rows, remapped = ing.read_shortages(path, DAY2, ing.old_vnr_map(self.packs())[0])
        self.assertEqual([(r[1], r[2]) for r in rows], [("522103", False), ("421130", True), ("005650", True)])
        self.assertEqual(remapped, 0)

    def test_two_old_numbers_of_one_pack_do_not_collide(self):
        path = self.root / "s.txt"
        path.write_text(shortage_txt(["005650", "522103"]), encoding="utf-8")
        rows, _ = ing.read_shortages(path, DAY2, ing.old_vnr_map(self.packs())[0])
        self.assertEqual([r[1] for r in rows], ["421130", "522103"])


class FakeCursor:
    """Answers the check queries; records every statement."""

    def __init__(self, last_register=("2026-49", 6), held_vnrs=5, previous=(DAY1, 21, 21)):
        self.answers = {"register_version": last_register, "count(vnr)": (held_vnrs,), "shortage_snapshot": previous}
        self.sql: list[str] = []
        self._next = None

    def execute(self, sql, params=None):
        self.sql.append(" ".join(sql.split()))
        self._next = next((v for k, v in self.answers.items() if k in sql), None)
        return self

    def fetchone(self):
        return self._next

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class FakeConn:
    def __init__(self, cur: FakeCursor):
        self.cur, self.commits = cur, 0

    def cursor(self):
        return self.cur

    def execute(self, sql, params=None):
        return self.cur.execute(sql, params)

    def commit(self):
        self.commits += 1


def rows(n: int, active: int | None = None) -> list[tuple]:
    active = n if active is None else active
    return [(DAY2, f"3{i:05d}", i < active, None, None, None, None, None) for i in range(n)]


class Refusals(Tmp):
    def test_header_only_file(self):
        for accept in (False, True):
            with self.assertRaisesRegex(ing.Refused, "header and no rows"):
                ing.check_shortages(FakeCursor(), DAY2, [], accept)

    def test_half_length_file(self):
        with self.assertRaisesRegex(ing.Refused, "10 rows .* had 21"):
            ing.check_shortages(FakeCursor(), DAY2, rows(10), False)

    def test_all_rows_but_most_ended(self):
        with self.assertRaisesRegex(ing.Refused, "3 active"):
            ing.check_shortages(FakeCursor(), DAY2, rows(21, active=3), False)

    def test_a_normal_day_passes(self):
        """711 rows after 772 is the largest drop between any two stored files of 2026: 92%."""
        self.assertEqual(ing.check_shortages(FakeCursor(previous=(DAY1, 772, 736)), DAY2, rows(711, 685), False), DAY1)
        self.assertEqual(ing.check_shortages(FakeCursor(), DAY2, rows(17), False), DAY1)  # 81%

    def test_first_snapshot_and_override(self):
        self.assertIsNone(ing.check_shortages(FakeCursor(previous=None), DAY2, rows(3), False))
        self.assertEqual(ing.check_shortages(FakeCursor(), DAY2, rows(3), True), DAY1)

    def test_missing_columns(self):
        path = self.root / "s.txt"
        path.write_text(shortage_txt(["522103"], header='"VNR";"Voimassa"'), encoding="utf-8")
        with self.assertRaisesRegex(ing.Refused, "lacks the columns SaatavuushairioAlkupaiva"):
            ing.read_shortages(path, DAY2, {})

    def test_register_checks(self):
        packs = [(p[0], p[1], p[2], ",".join(p[3]) or None) + (None,) * 7 + (p[4],) for p in PACKS]
        ing.check_register(FakeCursor(), ("2026-12-09", "2026-51"), packs, False)
        with self.assertRaisesRegex(ing.Refused, "no Versiotiedot"):
            ing.check_register(FakeCursor(), (None, None), packs, False)
        with self.assertRaisesRegex(ing.Refused, "none with a VNR"):
            ing.check_register(FakeCursor(), ("2026-12-09", "2026-51"), [], True)
        with self.assertRaisesRegex(ing.Refused, "3 packs, batch 2026-49 had 6"):
            ing.check_register(FakeCursor(), ("2026-12-09", "2026-51"), packs[:3], False)
        with self.assertRaisesRegex(ing.Refused, "5 packs with a VNR, the database holds 18378"):
            ing.check_register(FakeCursor(held_vnrs=18378), ("2026-12-09", "2026-51"), packs, False)
        ing.check_register(FakeCursor(held_vnrs=18378), ("2026-12-09", "2026-51"), packs, True)

    def test_refusal_reads_only(self):
        """A 3-row file after a 21-row snapshot: before ARC-120 this deleted nothing and wrote 18 'resolved' rows."""
        f = folder(self.root, DAY2, register_xml(), shortage_txt(FILLER[:3]))
        cur = FakeCursor()
        conn = FakeConn(cur)
        with self.assertRaises(ing.Refused):
            ing.ingest(conn, f, DAY2)
        self.assertEqual(conn.commits, 0)
        self.assertTrue(cur.sql and all(s.startswith("select") for s in cur.sql), cur.sql)

    def test_main_exits_non_zero_with_an_error_line(self):
        """daily_status counts a line with ERROR after the last success as a failed run."""
        f = folder(self.root, DAY2, register_xml(), shortage_txt([]))
        conn = mock.MagicMock()
        conn.__enter__.return_value = FakeConn(FakeCursor())
        with mock.patch.object(ing, "latest_local", return_value=f), mock.patch.object(ing, "connect", return_value=conn), \
                mock.patch.object(sys, "argv", ["ingest_fimea.py", "--skip-download"]), self.assertRaises(SystemExit) as e:
            ing.main()
        self.assertRegex(str(e.exception.code), r"^ERROR Fimea load refused, nothing written: the shortage file has a header")


def local_test_db() -> str | None:
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        return None
    u = urlparse(url)
    return url if u.hostname in ("127.0.0.1", "localhost") and u.port == 55322 else None


TABLES = ("substance", "composition", "composition_ingredient", "product", "pack", "register_version",
          "shortage_snapshot", "shortage_change", "end_date_observation", "event_log")


@unittest.skipUnless(local_test_db(), "needs TEST_DATABASE_URL on the local test stack (127.0.0.1:55322)")
class OnTheLocalStack(Tmp):
    """The real statements on Postgres, in a schema of their own. search_path holds only that schema, so the
    unqualified `update pack set vnr = null` cannot reach the shared tables."""

    def setUp(self):
        super().setUp()
        import psycopg
        self.schema = f"arc120_{os.getpid()}_{self._testMethodName[:30]}".lower()
        self.admin = psycopg.connect(local_test_db(), autocommit=True)
        s = self.schema
        self.admin.execute(f"create schema {s}")
        for t in TABLES:
            self.admin.execute(f"create table {s}.{t} (like public.{t} including all)")
        self.admin.execute(f"set search_path to {s}")
        self.admin.execute("create view shortage_current as select x.* from shortage_snapshot x "
                           "where x.snapshot_date = (select max(snapshot_date) from shortage_snapshot)")
        view = (ing.ROOT / "supabase" / "migrations" / "0002_pack_index.sql").read_text(encoding="utf-8")
        start = view.index("create materialized view")
        body = view[start:view.index(";", start) + 1]
        self.admin.execute(body)
        self.admin.execute("create unique index pack_index_vnr on pack_index (vnr)")
        self.conn = psycopg.connect(local_test_db(), options=f"-c search_path={s}")
        self.assertEqual(self.conn.execute("select current_schemas(false)").fetchone()[0], [s])
        self.conn.commit()

    def tearDown(self):
        self.conn.close()
        self.admin.execute(f"drop schema {self.schema} cascade")
        self.admin.close()
        super().tearDown()

    def state(self) -> dict:
        q = lambda sql: self.conn.execute(sql).fetchall()  # noqa: E731
        out = {"vnrs": q("select product_id, pack_no, vnr from pack order by 1, 2"),
               "snapshots": q("select snapshot_date, count(*), count(*) filter (where active) from shortage_snapshot group by 1 order by 1"),
               "changes": q("select seen_on, vnr, kind from shortage_change order by 1, 2, 3"),
               "versions": q("select batch, packs from register_version order by 1"),
               "short_packs": q("select vnr from pack_index where shortage_active order by 1")}
        self.conn.rollback()
        return out

    def load(self, day, register, shortages, **kw):
        with redirect_stdout(io.StringIO()):
            return ing.ingest(self.conn, folder(self.root, day, register, shortages), day, **kw)

    def test_shortage_on_the_second_old_number_shows_the_pack_short(self):
        # The 8 Dec snapshot as the old code stored it: Fimea's number, as filed.
        self.conn.execute("""insert into shortage_snapshot (snapshot_date, vnr, active, start_date, end_date)
                             select %s, v, true, '2026-05-04', '2026-12-23' from unnest(%s::text[]) v""",
                          (DAY1, FILLER + ["522103"]))
        self.conn.commit()
        res = self.load(DAY2, register_xml(), shortage_txt(FILLER + ["522103"]))
        st = self.state()
        self.assertEqual(st["short_packs"], [("421130",)])
        self.assertEqual(res["shortages"]["old_vnr_rows"], 1)
        self.assertEqual(st["changes"], [])  # no 'resolved' for 522103 and no 'new' for 421130
        self.assertEqual(self.conn.execute("select old_vnr from pack where vnr = '421130'").fetchone()[0], "005650,522103")
        self.assertEqual(self.conn.execute("select product_id from end_date_observation where vnr = '421130'").fetchone()[0],
                         "REL15772")
        self.assertEqual(self.conn.execute("select count(*) from event_log where source = 'fimea'").fetchone()[0], 1)

    def test_a_real_ending_is_still_resolved(self):
        self.load(DAY1, register_xml(), shortage_txt(FILLER + ["522103"]))
        self.load(DAY2, register_xml(run_date="2026-12-09", batch="2026-51"), shortage_txt(FILLER + ["522103"], inactive={"522103"}))
        st = self.state()
        self.assertEqual(st["changes"], [(DAY2, "421130", "resolved")])
        self.assertEqual(st["short_packs"], [])

    def refused(self, register, shortages):
        self.load(DAY1, register_xml(), shortage_txt(FILLER + ["522103"]))
        before = self.state()
        self.assertEqual(before["short_packs"], [("421130",)])
        with self.assertRaises(ing.Refused):
            self.load(DAY2, register, shortages)
        self.conn.rollback()
        self.assertEqual(self.state(), before)

    def test_header_only_file_writes_nothing(self):
        self.refused(register_xml(run_date="2026-12-09", batch="2026-51"), shortage_txt([]))

    def test_half_length_file_writes_nothing(self):
        self.refused(register_xml(run_date="2026-12-09", batch="2026-51"), shortage_txt(FILLER[:10] + ["522103"]))

    def test_register_without_packs_writes_nothing(self):
        self.refused(register_xml(packs=[], run_date="2026-12-09", batch="2026-51"), shortage_txt(FILLER + ["522103"]))

    def test_failure_after_the_register_upsert_keeps_the_previous_day(self):
        """Before ARC-120 the register was committed first: the VNR move below would have stayed, with the old shelf."""
        self.load(DAY1, register_xml(), shortage_txt(FILLER + ["522103"]))
        before = self.state()
        moved = PACKS[:1] + [("RELA", 1, "100009", (), True, False)] + PACKS[2:]
        with mock.patch.object(ing, "load_shortages", side_effect=RuntimeError("killed")), self.assertRaises(RuntimeError):
            self.load(DAY2, register_xml(packs=moved, run_date="2026-12-09", batch="2026-51"),
                      shortage_txt(FILLER + ["522103"]))
        self.conn.rollback()
        self.assertEqual(self.state(), before)

    def test_accept_drop_loads_a_short_file(self):
        self.load(DAY1, register_xml(), shortage_txt(FILLER + ["522103"]))
        self.load(DAY2, register_xml(run_date="2026-12-09", batch="2026-51"), shortage_txt(["522103"]), accept_drop=True)
        st = self.state()
        self.assertEqual(st["snapshots"][-1], (DAY2, 1, 1))
        self.assertEqual(len(st["changes"]), 20)  # the person who passed --accept-drop agreed to these endings


class OnsetUsesTwoWorkers(unittest.TestCase):
    """ARC-115: the default used to be -1, one process per core, which crashes this machine."""

    class Stop(Exception):
        pass

    def first_parallel(self, module, run):
        seen = []

        def parallel(n_jobs):
            seen.append(n_jobs)
            raise self.Stop

        with mock.patch.object(module, "Parallel", parallel), self.assertRaises(self.Stop):
            run()
        return seen[0]

    def test_heavy_and_headline_default(self):
        import forecast_heavy as fh
        import onset_headline as oh
        import test_onset_repro as repro
        frames = repro.made_up_frames()
        with mock.patch.object(fh, "load_inputs", return_value=frames), \
                mock.patch.object(fh, "connect", side_effect=AssertionError("connected")):
            self.assertEqual(self.first_parallel(fh, lambda: fh.main(["--today", repro.TODAY])), 2)
        with mock.patch.object(oh, "load_inputs", return_value=frames), \
                mock.patch.object(fh, "connect", side_effect=AssertionError("connected")):
            self.assertEqual(self.first_parallel(oh, lambda: oh.main(["--today", repro.TODAY])), 2)

    def test_openmp_is_capped(self):
        import forecast_onset  # noqa: F401
        self.assertTrue(os.environ.get("OMP_NUM_THREADS"))


if __name__ == "__main__":
    unittest.main()
