"""The calibrated-date table and the new-report scores as predict_ch.calibrated computed them on BWL's data to
6 Dec 2026 (rounded), for the unit tests of resolver/ and early_warning/: no data files needed."""


def _r(share, reports, low, high, rng):
    return {"share": share, "still_short": share * reports, "reports": reports, "distinct": int(reports),
            "range": rng, "low": low, "high": high}


CAL = {
    "snapshot": "2026-12-06",
    30: {"after": _r(0.82, 55.0, 0.82, 0.894, False), "before": _r(0.328, 42.0, 0.275, 0.508, True),
         "none": _r(1.0, 44.0, 1.0, 1.0, False)},
    90: {"after": _r(0.759, 25.1, 0.759, 0.892, True), "before": _r(0.165, 55.9, 0.15, 0.463, True),
         "none": _r(1.0, 41.0, 1.0, 1.0, False)},
}
SCORES = {
    "snapshot": "2026-12-06",
    30: {"reports": 43, "still_short": 33, "announced_raw": 0.163, "announced": 0.119, "model": 0.159},
    90: {"reports": 24, "still_short": 6, "announced_raw": 0.177, "announced": 0.148, "model": 0.2},
}
