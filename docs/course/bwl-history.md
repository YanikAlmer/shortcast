# BWL reports before June 2026: what exists

Written 8 Dec 2026 (ARC-88), following sources 1–3 and fixes 6–7 of the [model audit](model-audit-switzerland.md). Raw files are in the main checkout's `data/` (gitignored), never in git.

## Short answer

- **The closed reports since 2015 cannot be had from any public source.** BWL's LINDAS cube and its public dashboard start on 12 Jun 2026, and nothing publishes a closing date for older reports. Only the Meldestelle can give them out: we drafted a request to them.
- **Archived copies of BWL's old Excel list exist, many more than the audit found:** 16 distinct files in the Internet Archive (11 drug lists, 5 vaccine lists, stand dates 17 Mar 2022 – 23 Apr 2026) instead of 3. Together they hold **641 distinct reports** (612 drugs, 29 vaccines), with start dates from 2021 on. **None has a closing date**, so none has both a start and a real end.
- **What they are good for:** an independent check of the calibrated-date rates. Reports whose announced end had passed by the next list were still listed **32% of the time** (144 of 455 report pairs), and those announced for later **91%** (130 of 143). The cube's rates at 30 days are 33% and 82%. That is the audit's fix 1, the calibrated date as the forecast, holding on four years of independent lists.
- **As a ranking feature for new shortages they show nothing yet:** on the 26 backtest weeks, 5 of 41 new shortages caught against random's 4.0 (1–7). That is description only; the test is registered for weeks after 8 Dec 2026.

## What was checked

| Source | Result |
|---|---|
| LINDAS cubes from BWL (SPARQL, 3 queries) | Two cubes: `fones/supply-disruptions` and `fones/supply-disruptions-daily`, both version 1.0, created 12 Jun 2026, one named graph. Observations run from 12 Jun 2026 only; the earliest start date in them is 8 Dec 2022 and the earliest publication date 26 Jun 2025 (reports that were still open in June 2026). Dimensions: validFrom, status, product, ATC, GTIN, publication date, start date, expected end, last update, remark, count and three document links. **No closing-date dimension, no older version, no sibling cube with history, and no licence statement** in the cube's metadata |
| BWL's page and dashboard | The page says: "Die Daten werden seit dem 15. Juni 2026 täglich automatisch aktualisiert und auf dieser Webseite veröffentlicht." The dashboard is the visualize.admin.ch chart `7hTW8RHMU7PC`: a line chart of open reports on the daily cube and a table on the report cube. BWL's own guide ("Öffentliches Dashboard mit aktuellen Störungsmeldungen", PDF) confirms the open/closed filter, a time slider and "Daten herunterladen" as Excel or CSV. **So the export the transition plan asked us to verify exists, but it exports the cube, which starts on 12 Jun 2026.** There is no export of older closed reports |
| opendata.swiss | The BWL cube is not in the catalogue (two searches, 0 results), so it carries no catalogue terms |
| Internet Archive (CDX: 2 listings, after a first attempt answered 503) | 62 captures of `.xlsx` files on bwl.admin.ch, of which 16 distinct BWL shortage lists (by SHA-1): AZM drug list Apr 2022, Jul 2022, Aug 2023, Feb 2024, May 2024 (German and French copies differ by four rows), the successor "Publikation Versorgungsstörungen" Nov 2025, Jan 2026, Mar 2026, Apr 2026 (two editions a week apart), and vaccine lists Apr 2022, Jul 2022, Nov 2022, Feb 2024, May 2024. The page "Aktuelle Versorgungsstörungen" has 104 captures (74 with HTTP 200, Oct 2020 – Sep 2025). Every file was downloaded once and matched IA's digest |
| Keenable (Search, Fetch, Time Machine; 24 calls) | Time Machine holds the old German page only from 31 May 2026 (4 versions) and the French and Italian pages from May 2026; nothing from 2020–2025, and no stored copy of the Excel files. The 31 May 2026 version still lists "Versorgungsengpässe Heilmittel" as a download, so the Excel list ran until the cube replaced it. Keenable also found BWL's yearly Meldestelle reports (2017–18, 2019, 2019–20, 2021, 2021–22, PDF, aggregate counts only) and news items announcing each list update; neither was ingested |
| BWL's "Wirkstoffliste Teilmengenabgabe" | Monthly PDFs on the current page since Sep 2023: substances for which pharmacies may dispense partial packs because of a shortage. A substance-level history of serious shortages, worth a look for layer 1. Not ingested |

## The archived lists

`predict_ch/fetch_bwl_history.py` lists and downloads the files (`--download`) and parses them with `early_warning/xlsx.py` into `data/ch/bwl_history/archive_rows.csv`, one row per report per list. A report is identified by its pack id and start date.

| | |
|---|---|
| Rows (report × list) | 1,180 in 16 lists |
| Distinct reports | 641: 472 keyed by Pharmacode (lists of 2022 – May 2024), 166 by GTIN (Nov 2025 – Apr 2026), 3 with neither |
| Start year | 2018: 1, 2020: 3, 2021: 40, 2022: 141, 2023: 190, 2024: 102, 2025: 60, 2026: 94, 2027: 2 (announced) |
| Fields | Publication date, last update (511 of 641), Pharmacode or GTIN, ATC (all), product name, start date (633), expected duration, remark (640), up to three document links. **No closing date** |
| Expected duration | A date 440, a quarter 44, a month 2, a year 4, "definitiv" (withdrawal) 92, "in Abklärung" or "unbekannt" 59 |
| Start and real end | 0. 321 reports appear in one list only; their end lies somewhere before the next capture, which can be up to 18 months later |
| Join to our keys | ATC: 173 codes, 154 of them among the 353 notifiable units; 609 reports have a unit's ATC. GTIN: 52 of the 166 GTIN reports are the same report in the cube (GTIN and start date; 61 by GTIN alone). Pharmacode: needs a Pharmacode-to-GTIN table (Refdata or similar, terms not verified), not done |

Compared with the 1,500–2,000 reports since 2015: the lists cover 2021 onward, and only the reports open on 11 days. A report that opened and closed between two captures (Jul 2022 → Aug 2023 is 13 months, May 2024 → Nov 2025 is 18) is missing. They are cross-sections, not a history.

## Terms

| What | Sentence found | Where |
|---|---|---|
| Swissmedic register on opendata.swiss (`terms_open`) | "Freie Nutzung. Sie dürfen diesen Datensatz für nicht kommerzielle Zwecke nutzen. Sie dürfen diesen Datensatz für kommerzielle Zwecke nutzen. Eine Quellenangabe wird empfohlen (Autor, Titel und Link zum Datensatz)." And for every dataset: "Die Bedingungen für die Nutzung der von Organisationen auf opendata.swiss zur Verfügung gestellten Daten richten sich nach der geltenden Gesetzgebung." | opendata.swiss/de/terms-of-use, read 8 Dec 2026 |
| BWL's publications (bwl.admin.ch) | **No reuse clause found.** The legal notice only says: "Unter www.bwl.admin.ch publiziert das Bundesamt für wirtschaftliche Landesversorgung BWL Informationen zur wirtschaftlichen Landesversorgung. Rechtliche Grundlage sind die Artikel 10 bis 11 des Regierungs- und Verwaltungsorganisationsgesetzes." It links the federal legal page (admin.ch/gov/de/start/rechtliches.html), which answered **403 Access Denied**; it was not retried | bwl.admin.ch/de/impressum-auf-deutsch |
| LINDAS cube | No licence or terms triple in the cube's metadata, and the cube is not on opendata.swiss | SPARQL, 8 Dec 2026 |
| Internet Archive copies | IA's own terms were not read | — |

So BWL's terms for reuse could not be quoted. The archived lists are BWL's own publications that BWL published for the public; we use them for analysis and show only aggregates. The e-mail asks the Meldestelle to confirm this.

## The tests (part C)

Rules fixed and committed before any run (commit `aebf853`, `early_warning/history.py`, DECISIONS 8 Dec 2026).

**1. Archived lists as a layer-1 feature.** `archived` = the unit's ATC code is in at least one of the 16 lists; 154 of 353 units carry it (frozen in `early_warning/archived_20261208.csv`). Description on the 26 backtest weeks (frozen 6 Dec data, weeks already looked at):

| New-only list | Layer 1 | Layer 1 + archived | Random (1,000 lists) |
|---|---|---|---|
| New shortages caught by the last list (of 41) | 4 | 5 | 4.0 (1–7) |
| ... by any of the six lists | 4 | 6 | 18.0 (12–24) |
| Weekly hits | 13 | 17 | 21.0 (14–28) |
| Main list, weekly hits | 99 | 101 | 29.2 (21–38) |

The flag is on for 28 of the 41 new shortages, but also for 154 of the 353 units, so it hardly separates them. No gain is visible; nothing is concluded from these weeks. **The test** is registered as layer 2b's: forecast dates after 8 Dec 2026, new shortages caught by the last new-only list against 1,000 random lists, pass at one-sided p < 0.05, read only after 50 new shortages (`BWL_DATA=live python -m early_warning.history --prospective`). Today it prints "Nothing to score".

**2. Calibrated date fitted on history.** Could not run: there is no closing date in any list. The description defined in its place (`--slip`): for consecutive drug lists at least 28 days apart with the same pack key, and the last list against the cube's first snapshot, the share of reports still listed.

| From → to | Announced back before "to": still listed | Announced back after: still listed | Withdrawals: still listed |
|---|---|---|---|
| 31 Mar 2022 → 4 Jul 2022 | 29 of 51 | 6 of 7 | 2 of 12 |
| 4 Jul 2022 → 9 Aug 2023 | 3 of 65 | 3 of 3 | 0 of 20 |
| 9 Aug 2023 → 31 Jan 2024 | 23 of 118 | 12 of 15 | 0 of 10 |
| 31 Jan 2024 → 23 May 2024 | 34 of 85 | 19 of 19 | — |
| 17 Nov 2025 → 16 Jan 2026 | 14 of 33 | 15 of 18 | 8 of 8 |
| 16 Jan 2026 → 2 Mar 2026 | 13 of 29 | 24 of 24 | 4 of 11 |
| 2 Mar 2026 → 16 Apr 2026 | 16 of 36 | 26 of 28 | 19 of 27 |
| 23 Apr 2026 → cube, 12 Jun 2026 | 12 of 38 | 25 of 29 | 15 of 23 |
| **Pooled** | **144 of 455 (32%)** | **130 of 143 (91%)** | 48 of 111 (43%) |

Read with care: the gaps differ from a fixed 30-day horizon, the long gap of 2022–23 pulls "before" down, a changed start date counts as "gone", and a withdrawn pack leaves the list without coming back, so "still listed" is not "still short" for withdrawals. Still, it is the same two rates the duration model's calibrated date rests on, from data the model never saw.

## Our own copy from now on (parts A and D)

- **BWL cube:** kept daily without loss since 8 Dec 2026, with the 6 Dec 2026 download frozen as the basis of every backtest on record. Layout, scheduling and backup: [`predict_ch/README.md`](../../predict_ch/README.md#our-copy-of-the-cube-arc-88). The first run found no observation dropped since 6 Dec (64 new ones for 7 Dec).
- **Swissmedic register (opendata.swiss):** every download now also keeps `data/ch/early_warning/raw/monthly/swissmedic_ogd_<export date>.zip`; the export of 30 Nov 2026 is the first. Run `make ch-register-monthly` once a month.
- **Spezialitätenliste: not done.** It is not on opendata.swiss (two catalogue searches) but on BAG's own ePL site, and its terms are not verified. Whether to keep monthly copies from there is the owner's decision.

## What this needed

| Host | Requests | Downloaded | Notes |
|---|---|---|---|
| lindas.admin.ch | 3 SPARQL queries + the daily fetch (2 queries) | under 0.1 MB + 7.5 MB | All 200 |
| www.bwl.admin.ch | 2 | 0.3 MB | Page and legal notice |
| visualize.admin.ch | 1 | 13 kB | Dashboard config |
| www.admin.ch | 1 | — | 403, stopped |
| opendata.swiss | 5 | 0.2 MB | Catalogue and terms |
| web.archive.org | 19 | 0.7 MB | 3 CDX listings (the first answered 503 "Temporarily Offline"; the next, a few minutes later, worked) and 16 files |
| Keenable | 24 calls | — | Limit was 100; key not printed |

No request went to drugshortage.ch or swissmedic.ch. Run time: the daily fetch about 3 s, the archive parse under 1 s, the description run about 2 s.

## Not checked

- The federal legal page and IA's terms (above).
- The yearly Meldestelle reports and the "Teilmengenabgabe" lists (leads, not ingested).
- A Pharmacode-to-GTIN table, so the 472 Pharmacode reports join only by ATC.
- Whether the Internet Archive holds more lists under URLs that do not end in `.xlsx`.
