// German for the Swiss pages' own data (ARC-80). early_warning/stockup.py and resolver/ write their notes and reasons
// in English, built from fixed sentences and templates; some are stored as plain text columns. Instead of a migration
// and a republish, the web app reads each stored English text as the sequence of those fixed sentences and templates
// and writes the German one. A text it does not recognise (a template changed in Python, or a note the resolver's
// agent wrote itself) stays English, whole: never half translated.
//
// Quotes from official sources are never passed through here: BWL's remark, the quoted passages and the register's
// pack names stay as they are. Pack names inside a sentence are copied over unchanged.
//
// The German is a draft for a native speaker and a pharmacist to check. Swiss spelling (ss), formal «Sie».
// The English templates are pinned by web/lib/ch-fixtures/stockup-texts.json (written by
// early_warning/tests/test_stockup_texts.py) and web/lib/resolver-fixtures/plans.json; ch-de.test.ts renders them all.
//
// Pure functions only: components/stockup-qty.tsx (a client component) imports deR5.

import type { PlanPage, ResolverPlan } from "./resolver-plan";
import type { RuleResult } from "./rules";
import type { RunParams, Stockup, StockupItem, Suggestion } from "./stockup";

// ───────────────────────── dates ─────────────────────────

const MONTH: Record<string, string> = {
  Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12",
};

/** "21 Aug 2026" (stockup.py _date) or "2026-08-21" as a de-CH date, as the pages show dates (the stock-up list
 *  with short months, the plan page with long ones). Null if neither. */
export function deDate(s: string, month: "short" | "long" = "short"): string | null {
  let iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  const m = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(s);
  if (m && MONTH[m[2]]) iso = `${m[3]}-${MONTH[m[2]]}-${m[1].padStart(2, "0")}`;
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("de-CH", { day: "numeric", month, year: "numeric", timeZone: "UTC" });
}

// ───────────────────────── names ─────────────────────────

/** stockup.py CATEGORIES labels. */
export const CATEGORY_DE: Record<string, string> = {
  "Fever and pain": "Fieber und Schmerzen",
  "Children's fever medicine": "Fiebermittel für Kinder",
  "Cough and cold": "Husten und Erkältung",
  "Salbutamol inhaler": "Salbutamol-Inhalator",
  "Flu antiviral": "Grippe-Virostatikum",
  "Antibiotic for bacterial waves (strep A)": "Antibiotikum für bakterielle Wellen (Streptokokken A)",
  "Macrolide (Mycoplasma)": "Makrolid (Mykoplasmen)",
};
/** stockup.py PATHOGEN_NAME. */
export const PATHOGEN_DE: Record<string, string> = { Flu: "Grippe", "COVID-19": "COVID-19", RSV: "RSV" };
/** pipeline/forecast_surge.py BAG_UNIT. */
export const UNIT_DE: Record<string, string> = {
  "lab-confirmed cases": "laborbestätigte Fälle",
  "RSV detections in Sentinella samples": "RSV-Nachweise in Sentinella-Proben",
};
/** stockup.py BWL_LABEL and BAG_LABEL: the link text of a reason's source. */
export const LABEL_DE: Record<string, string> = {
  "BWL shortage report (open data, LINDAS)": "Engpassmeldung des BWL (offene Daten, LINDAS)",
  "BAG Infectious Diseases Dashboard": "Infektionskrankheiten-Dashboard des BAG",
};
/** stockup.py ILLNESS_MAP: the waves and the medicines they move (a draft map, as the page says). */
export const WAVE_DE: Record<string, string> = {
  "Flu, RSV and COVID": "Grippe, RSV und COVID",
  Flu: "Grippe",
  "Bacterial waves such as strep A": "Bakterielle Wellen wie Streptokokken A",
  Mycoplasma: "Mykoplasmen",
};
export const MEDICINES_DE: Record<string, string> = {
  "Paracetamol and ibuprofen, above all children's syrups; cough and cold products; salbutamol inhalers":
    "Paracetamol und Ibuprofen, vor allem Sirupe für Kinder; Husten- und Erkältungsmittel; Salbutamol-Inhalatoren",
  Oseltamivir: "Oseltamivir",
  "Amoxicillin, amoxicillin with clavulanic acid, penicillin V": "Amoxicillin, Amoxicillin mit Clavulansäure, Penicillin V",
  Macrolides: "Makrolide",
};

// ───────────────────────── sentences and templates ─────────────────────────

/** Whole sentences (or labels) the Python code writes as they are. */
const FIXED: Record<string, string> = {
  // early_warning/stockup.py
  "BWL gives no expected end.": "Das BWL nennt kein voraussichtliches Ende.",
  "The supplier cannot deliver this pack now or soon: no order quantity. Look at the alternatives instead.":
    "Der Lieferant kann diese Packung jetzt und in nächster Zeit nicht liefern: keine Bestellmenge. Prüfen Sie stattdessen die Alternativen.",
  "Not on BWL's list of vital substances, so there is no supplier forecast for this pack.":
    "Nicht auf der Liste der lebenswichtigen Wirkstoffe des BWL, daher gibt es für diese Packung keine Lieferprognose.",
  "No usage given, so no sell-out date. Enter monthly usage to get one.":
    "Kein Verbrauch angegeben, daher kein Datum, an dem der Bestand aufgebraucht ist. Geben Sie den Monatsverbrauch ein, um eines zu erhalten.",
  // resolver/rules.py
  "DRAFT ladder: a reading of official documents by a model. No pharmacist has confirmed it. The pharmacist decides and approves; nothing is ordered or sent.":
    "ENTWURF der Stufenfolge: eine Lesart amtlicher Dokumente durch ein Modell. Keine Apothekerin und kein Apotheker hat sie bestätigt. Die Apothekerin oder der Apotheker entscheidet und gibt frei; nichts wird bestellt oder gesendet.",
  "The choice of medicine and dose is yours. This note is a draft; the pharmacist reviews it before it is sent.":
    "Die Wahl von Arzneimittel und Dosis liegt bei Ihnen. Diese Notiz ist ein Entwurf; die Apothekerin oder der Apotheker prüft sie vor dem Versand.",
  "The prescribed pack cannot be supplied at present. The pharmacy can dispense a pack with the same active substance, strength and form from the list below, and informs you of the substitution.":
    "Die verordnete Packung ist derzeit nicht lieferbar. Die Apotheke kann eine Packung mit gleichem Wirkstoff, gleicher Stärke und gleicher Form aus der Liste unten abgeben und informiert Sie über die Substitution.",
  "The prescribed pack cannot be supplied at present, and no pack with the same strength and form was found. Packs of the same active substance in another strength or form are listed below. Dispensing one of them needs your agreement.":
    "Die verordnete Packung ist derzeit nicht lieferbar, und es wurde keine Packung mit gleicher Stärke und Form gefunden. Packungen mit demselben Wirkstoff in anderer Stärke oder Form sind unten aufgeführt. Für die Abgabe einer davon braucht es Ihr Einverständnis.",
  "The prescribed pack cannot be supplied at present, and the pharmacy found no pack of the same active substance that it can dispense. A medicine with a different active substance is your decision.":
    "Die verordnete Packung ist derzeit nicht lieferbar, und die Apotheke hat keine Packung mit demselben Wirkstoff gefunden, die sie abgeben kann. Ein Arzneimittel mit einem anderen Wirkstoff ist Ihr Entscheid.",
  "A medicine with a different active substance is your decision; the pharmacy does not propose one.":
    "Ein Arzneimittel mit einem anderen Wirkstoff ist Ihr Entscheid; die Apotheke schlägt keines vor.",
  "Send only after the pack (or the alternative pack) has been ordered, has arrived and is set aside for the patient. The plan does not know the pharmacy's shelf.":
    "Erst senden, wenn die Packung (oder die Alternativpackung) bestellt, eingetroffen und für die Patientin oder den Patienten zurückgelegt ist. Der Plan kennt das Lager der Apotheke nicht.",
  "Send only after the prescriber has agreed to the other strength or form.":
    "Erst senden, wenn die verschreibende Person der anderen Stärke oder Form zugestimmt hat.",
  "Send only when the note for the prescriber is ready to be picked up.":
    "Erst senden, wenn die Notiz für die verschreibende Person zum Abholen bereit ist.",
  "Send only when the pack is on the shelf and set aside for the patient.":
    "Erst senden, wenn die Packung im Regal steht und für die Patientin oder den Patienten zurückgelegt ist.",
  "BWL's remark on the report": "Bemerkung des BWL zur Meldung",
  // resolver/workflow.py, the steps' notes
  "BWL's remark on the report says the market is still supplied with this product.":
    "Laut der Bemerkung des BWL zur Meldung wird der Markt mit diesem Produkt weiter versorgt.",
  "Authorised packs with the same substance, strength and form that are not on BWL's list.":
    "Zugelassene Packungen mit gleichem Wirkstoff, gleicher Stärke und gleicher Form, die nicht auf der Liste des BWL stehen.",
  "Authorised packs of the same substance in another strength or form, or whose register name does not show the strength.":
    "Zugelassene Packungen desselben Wirkstoffs in anderer Stärke oder Form, oder deren Name im Register die Stärke nicht zeigt.",
  "The substance is on BWL's list for partial quantities.": "Der Wirkstoff steht auf der Liste des BWL für Teilmengen.",
  "Next in BAG's order after a Swiss alternative. Not checked for this pack.":
    "Nächster Schritt in der Reihenfolge des BAG nach einer Schweizer Alternative. Für diese Packung nicht geprüft.",
  "Last in BAG's order. Not checked for this pack.": "Letzter Schritt in der Reihenfolge des BAG. Für diese Packung nicht geprüft.",
  // resolver/tools.py
  "A probability from a small model, not a date. It says nothing about which alternative to use.":
    "Eine Wahrscheinlichkeit aus einem kleinen Modell, kein Datum. Sie sagt nichts darüber, welche Alternative zu wählen ist.",
  "No forecast: the model estimates how long an open BWL report lasts, and this pack has none.":
    "Keine Prognose: Das Modell schätzt, wie lange eine offene Meldung des BWL dauert, und diese Packung hat keine.",
  "No forecast for this report (the model had no row for it on the snapshot day).":
    "Keine Prognose für diese Meldung (das Modell hatte am Stichtag keine Zeile dafür).",
  "The backtest file is missing, so no accuracy can be stated.": "Die Backtest-Datei fehlt, daher lässt sich keine Genauigkeit angeben.",
  "Six months of data; every interval is wide.": "Daten aus sechs Monaten; jedes Intervall ist breit.",
  // predict_ch/calibrated.py and resolver/tools.py: BWL's date read with its track record (ARC-86)
  "BWL's remark says the product is withdrawn from the market; no return is announced.":
    "Laut der Bemerkung des BWL wird das Produkt vom Markt zurückgezogen; eine Rückkehr ist nicht angekündigt.",
  "No return is announced.": "Eine Rückkehr ist nicht angekündigt.",
  "No forecast: the table describes open BWL reports, and this pack has none.":
    "Keine Prognose: Die Tabelle beschreibt offene Meldungen des BWL, und diese Packung hat keine.",
  "A count of past reports, not a date. It says nothing about which alternative to use.":
    "Eine Zählung früherer Meldungen, kein Datum. Sie sagt nichts darüber, welche Alternative zu wählen ist.",
  "A fact from BWL's report, not a forecast.": "Eine Tatsache aus der Meldung des BWL, keine Prognose.",
  "Too few new reports to test this table yet.": "Noch zu wenige neue Meldungen, um diese Tabelle zu prüfen.",
  "A small model (logistic regression) was also tested and did not beat this table, so the table is shown.":
    "Ein kleines Modell (logistische Regression) wurde ebenfalls getestet und war nicht besser als diese Tabelle; deshalb wird die Tabelle gezeigt.",
  "Whether Swissmedic approved a pack in foreign packaging for this shortage (Art. 9b para. 2 HMG) is published on swissmedic.ch only. Its terms of use forbid automated queries, so this tool does not look.":
    "Ob Swissmedic für diesen Engpass eine Packung in ausländischer Aufmachung bewilligt hat (Art. 9b Abs. 2 HMG), wird nur auf swissmedic.ch veröffentlicht. Die Nutzungsbedingungen verbieten automatisierte Abfragen, daher sieht dieses Werkzeug nicht nach.",
  // resolver/rules.py, what the rules changed in a plan
  "sentence with a dosing instruction removed": "Satz mit einer Dosierungsanweisung entfernt",
  "sentence recommending a therapy removed": "Satz mit einer Therapieempfehlung entfernt",
  "sentence naming another active substance removed": "Satz entfernt, der einen anderen Wirkstoff nennt",
  "step dropped: BWL reports the pack back in stock": "Schritt entfernt: Das BWL meldet die Packung wieder als lieferbar",
  "step names another active substance: taken off the ladder, the prescriber decides":
    "Schritt nennt einen anderen Wirkstoff: aus der Stufenfolge genommen, die verschreibende Person entscheidet",
  "quote dropped: not word for word in a passage this run was given": "Zitat entfernt: nicht wörtlich in einer Passage, die dieser Lauf erhalten hat",
  "step dropped: no get_shortage result with a BWL remark": "Schritt entfernt: Die Abfrage der BWL-Meldung ergab keine Bemerkung des BWL",
  "step dropped: BWL's remark is not quoted": "Schritt entfernt: Die Bemerkung des BWL ist nicht zitiert",
  "step dropped: no find_interchangeable result for this pack": "Schritt entfernt: Die Suche nach austauschbaren Packungen ergab für diese Packung nichts",
  "pack with another active substance: taken off the ladder, the prescriber decides":
    "Packung mit anderem Wirkstoff: aus der Stufenfolge genommen, die verschreibende Person entscheidet",
  "pack dropped: not in the find_interchangeable result of this run": "Packung entfernt: nicht im Ergebnis der Suche nach austauschbaren Packungen in diesem Lauf",
  "pack dropped: it is on BWL's list itself": "Packung entfernt: Sie steht selbst auf der Liste des BWL",
  "step dropped: no pack left that a tool result backs": "Schritt entfernt: keine Packung mehr, die ein Werkzeugergebnis stützt",
  "step dropped: no check_partial_quantity result that says the substance is on the list":
    "Schritt entfernt: Die Prüfung der Teilmengenliste zeigt den Wirkstoff nicht auf der Liste",
  "step dropped: no checked quote from an official passage": "Schritt entfernt: kein geprüftes Zitat aus einer amtlichen Passage",
  // ARC-128: the step to compare by hand, withdrawn packs and narcotics
  "The prescribed pack cannot be supplied at present. For the packs of the same active substance listed below, the register does not show whether the strength is the same; the pharmacy compares them before it dispenses one. Dispensing another strength or form needs your agreement.":
    "Die verordnete Packung ist derzeit nicht lieferbar. Bei den unten aufgeführten Packungen mit demselben Wirkstoff zeigt das Register nicht, ob die Stärke gleich ist; die Apotheke vergleicht sie, bevor sie eine davon abgibt. Für die Abgabe einer anderen Stärke oder Form braucht es Ihr Einverständnis.",
  "This medicine is a narcotic (dispensing category A+). This plan has not checked the narcotics rules for dispensing another pack, strength or form; the pharmacy checks them before it dispenses.":
    "Dieses Arzneimittel ist ein Betäubungsmittel (Abgabekategorie A+). Dieser Plan hat die Regeln für Betäubungsmittel bei der Abgabe einer anderen Packung, Stärke oder Form nicht geprüft; die Apotheke prüft sie, bevor sie abgibt.",
  "Authorised packs of the same substance in another strength or form.":
    "Zugelassene Packungen desselben Wirkstoffs in anderer Stärke oder Form.",
  "Authorised packs of the same substance. The register does not show whether their strength is the same as this pack's: compare them by hand.":
    "Zugelassene Packungen desselben Wirkstoffs. Das Register zeigt nicht, ob ihre Stärke dieselbe ist wie bei dieser Packung: von Hand vergleichen.",
  "pack dropped: BWL reported it as withdrawn from the market": "Packung entfernt: Das BWL hat sie als vom Markt zurückgezogen gemeldet",
};

type Rule = { re: RegExp; de: (m: RegExpExecArray) => string | null };

const D = String.raw`(\d{1,2} [A-Z][a-z]{2} \d{4}|\d{4}-\d{2}-\d{2})`; // a date as stockup.py or resolver/ writes it
const N = String.raw`(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)`; // a number as Python's :g writes it
let monthStyle: "short" | "long" = "short"; // set by deText for the length of one call
const date = (s: string) => deDate(s, monthStyle);
const cat = (s: string) => CATEGORY_DE[s] ?? null;
const all = (...parts: (string | null)[]) => (parts.some((p) => p === null) ? null : parts.join(""));
const thousands = (s: string) => s.replace(/,/g, "’"); // "6,460" as de-CH writes it
/** The patient scripts and the prescriber note's purposes by name (lib/i18n.ts resolver.scriptName and purpose), so no
 *  identifier is left inside a German sentence. An unknown key makes the whole text stay English. */
const SCRIPT_DE: Record<string, string> = {
  set_aside: "Packung zurückgelegt", solution_ready: "Lösung bereit", see_doctor: "zur Ärztin oder zum Arzt", back_in_stock: "wieder an Lager",
};
const PURPOSE_DE: Record<string, string> = {
  none: "keine Notiz nötig", inform_substitution: "über eine Substitution informieren", ask_agreement: "das Einverständnis einholen",
  ask_new_prescription: "um ein neues Rezept bitten", compare_first: "mitteilen, dass die Packungen zuerst verglichen werden",
};
/** The ladder's steps by name (lib/i18n.ts resolver.kind, short), for the rules' log. */
const KIND_DE: Record<string, string> = {
  bwl_supply: "Bemerkung des BWL", same_substance_pack: "Gleicher Wirkstoff, gleiche Stärke und Form",
  other_strength_or_form: "Gleicher Wirkstoff in anderer Stärke oder Form", not_comparable: "Gleicher Wirkstoff, Stärke von Hand vergleichen",
  partial_quantity: "Teilmenge", import: "Import", magistral: "Magistralrezeptur",
};
const key = (table: Record<string, string>, k: string) => (Object.prototype.hasOwnProperty.call(table, k) ? table[k] : null);
/** "BWL's date is more than N days away" (m[1]) or "within N days or already past" (m[2]). */
const bwlDate = (m: RegExpExecArray) =>
  m[1] ? `Das Datum des BWL liegt mehr als ${m[1]} Tage entfernt` : `Das Datum des BWL liegt innerhalb von ${m[2]} Tagen oder ist schon vorbei`;

/** Templates, each matching one sentence (or a sentence's tail up to the end of the text, with `$`). */
const RULES: Rule[] = [
  // early_warning/stockup.py, the reasons
  { re: new RegExp(String.raw`BWL lists a shortage of this pack that starts on ${D}\.`, "y"),
    de: (m) => all("Das BWL meldet für diese Packung einen Engpass ab ", date(m[1]), ".") },
  { re: new RegExp(String.raw`This pack is on BWL's shortage list \((since|announced for) ${D}\)\.`, "y"),
    de: (m) => all("Diese Packung steht auf der Engpassliste des BWL (", m[1] === "since" ? "seit " : "angekündigt ab ", date(m[2]), ").") },
  { re: new RegExp(String.raw`BWL's expected end: ${D}\.`, "y"), de: (m) => all("Voraussichtliches Ende laut BWL: ", date(m[1]), ".") },
  { re: new RegExp(String.raw`BWL's end date is ${D}, the placeholder it writes when no date is known\.`, "y"),
    de: (m) => all("Als Ende nennt das BWL den ", date(m[1]), ", den Platzhalter, den es einträgt, wenn kein Datum bekannt ist.") },
  { re: /Our duration model: (\d+%) chance it is (still short|short) 30 days from now, (\d+%) 90 days from now\./y,
    de: (m) => `Unser Modell zur Dauer des Engpasses: ${m[1]} Wahrscheinlichkeit, dass sie in 30 Tagen ${m[2] === "short" ? "knapp" : "noch knapp"} ist, ${m[3]} in 90 Tagen.` },
  { re: new RegExp(String.raw`Another pack of the same substance is on BWL's shortage list now: (.+?)(?:, since ${D})?(?: \((\d+) open reports for this substance\))?\.$`, "y"),
    de: (m) => all("Eine andere Packung desselben Wirkstoffs steht jetzt auf der Engpassliste des BWL: ", m[1],
      m[2] ? all(", seit ", date(m[2])) : "", m[3] ? ` (${m[3]} offene Meldungen zu diesem Wirkstoff)` : "", ".") },
  { re: new RegExp(String.raw`Another pack of the same substance was on BWL's shortage list in the last 90 days: (.+) \(last listed ${D}\)\.$`, "y"),
    de: (m) => all("Eine andere Packung desselben Wirkstoffs stand in den letzten 90 Tagen auf der Engpassliste des BWL: ", m[1], " (zuletzt gelistet ", date(m[2]), ").") },
  { re: /A pack of the same substance is being withdrawn from the market \(BWL remark\): (.+)\.$/y,
    de: (m) => `Eine Packung desselben Wirkstoffs wird vom Markt zurückgezogen (Bemerkung des BWL): ${m[1]}.` },
  { re: new RegExp(String.raw`BWL lists a coming shortage of another pack of the same substance: (.+), from ${D}\.$`, "y"),
    de: (m) => all("Das BWL meldet einen kommenden Engpass bei einer anderen Packung desselben Wirkstoffs: ", m[1], ", ab ", date(m[2]), ".") },
  { re: /A related medicine in the same chemical group \(([A-Z0-9]+)\) is on BWL's shortage list: (.+)\.$/y,
    de: (m) => `Ein verwandtes Arzneimittel derselben chemischen Gruppe (${m[1]}) steht auf der Engpassliste des BWL: ${m[2]}.` },
  { re: new RegExp(String.raw`(Flu|COVID-19|RSV) in Switzerland: (\S+) → (\S+) (.+?) in the last two weeks \(to (\d{4}-W\d{2})\)\. Forecast for the next two weeks: ×${N}\. (.+) sells faster in this wave \(draft map, to be confirmed by a pharmacist\)\.(?: COVID is less reliable as an alarm: in past seasons this forecast caught (\d+) of (\d+) surges, and about one in four of its (\d+) surge alerts was right \(flu: (\d+) of (\d+) surges caught\)\.)?$`, "y"),
    // the COVID sentence is optional: reasons stored before ARC-93 end after the draft-map note
    de: (m) => all(PATHOGEN_DE[m[1]], ` in der Schweiz: ${m[2]} → ${m[3]} `, UNIT_DE[m[4]] ?? null, ` in den letzten zwei Wochen (bis ${m[5]}). Prognose für die nächsten zwei Wochen: ×${m[6]}. `,
      "Mittel der Gruppe «", cat(m[7]), "» verkaufen sich in dieser Welle schneller (Entwurf der Zuordnung, von einer Apothekerin oder einem Apotheker zu bestätigen).",
      m[8] ? ` Als Alarm ist COVID weniger zuverlässig: In früheren Saisons erkannte diese Prognose ${m[8]} von ${m[9]} Anstiegen, und etwa jeder vierte ihrer ${m[10]} Anstiegsalarme traf zu (Grippe: ${m[11]} von ${m[12]} Anstiegen erkannt).` : "") },
  // predict_ch/calibrated.py: BWL's date read with its track record, in the stock-up reason and the plan (ARC-86)
  { re: /BWL's date is (?:more than (\d+) days away|within (\d+) days or already past): in the reports so far, (?:about )?(\d+) of (\d+) such packs were still short after (\d+) days\./y,
    de: (m) => `${bwlDate(m)}: In den bisherigen Meldungen waren rund ${m[3]} von ${m[4]} solchen Packungen nach ${m[5]} Tagen noch knapp.` },
  { re: /BWL's date is (?:more than (\d+) days away|within (\d+) days or already past): in the reports so far, between (\d+%) and (\d+%) of such packs were still short after (\d+) days, depending on which closures count as back in supply \((?:about )?(\d+) of (\d+) with the labels used\)\./y,
    de: (m) => `${bwlDate(m)}: In den bisherigen Meldungen waren zwischen ${m[3]} und ${m[4]} solcher Packungen nach ${m[5]} Tagen noch knapp, je nachdem, welche Abschlüsse als wieder lieferbar gelten (rund ${m[6]} von ${m[7]} mit der verwendeten Zuordnung).` },
  { re: /BWL's date is (?:more than (\d+) days away|within (\d+) days or already past): too few past reports to give a share\./y,
    de: (m) => `${bwlDate(m)}: Zu wenige frühere Meldungen, um einen Anteil anzugeben.` },
  // early_warning/stockup.py, the supplier note (ARC-86: a follow-on warning, with the evidence behind the rate)
  { re: /Rank (\d+) of (\d+) vital substances this week\. This is a follow-on warning: it rises when BWL recently reported another pack of this substance, or of a related one, short\. In past weeks, about one in (five|ten) substances (?:in the top (\d+)|ranked (\d+) to (\d+)) got a new BWL report within six weeks, usually for another pack \((\d+%), (\d+) of (\d+) weekly entries from (\d+) substances; 90% interval (\d+) to (\d+)%; all substances: (\d+%)\)\. It does not foresee shortages of substances with no open report\.$/y,
    de: (m) => {
      const where = m[4] ? `unter den ersten ${m[4]}` : `auf Rang ${m[5]} bis ${m[6]}`;
      return `Rang ${m[1]} von ${m[2]} lebenswichtigen Wirkstoffen diese Woche. Dies ist eine Folgewarnung: Sie steigt, wenn das BWL kürzlich eine andere Packung dieses Wirkstoffs oder eines verwandten Wirkstoffs als knapp gemeldet hat. In früheren Wochen erhielt etwa jeder ${m[3] === "five" ? "fünfte" : "zehnte"} Wirkstoff ${where} innert sechs Wochen eine neue Meldung des BWL, meist für eine andere Packung (${m[7]}, ${m[8]} von ${m[9]} wöchentlichen Einträgen aus ${m[10]} Wirkstoffen; 90-%-Intervall ${m[11]} bis ${m[12]}%; alle Wirkstoffe: ${m[13]}). Engpässe bei Wirkstoffen ohne offene Meldung sieht die Rangfolge nicht voraus.`;
    } },
  { re: /Rank (\d+) of (\d+) vital substances this week\. In past weeks, (\d+%) of substances ranked below (\d+) or without a signal got a new BWL report within six weeks \(([\d,]+) of ([\d,]+) weekly entries; all substances: (\d+%)\)\. It does not foresee shortages of substances with no open report\.$/y,
    de: (m) => `Rang ${m[1]} von ${m[2]} lebenswichtigen Wirkstoffen diese Woche. In früheren Wochen erhielten ${m[3]} der Wirkstoffe unterhalb von Rang ${m[4]} oder ohne Signal innert sechs Wochen eine neue Meldung des BWL (${thousands(m[5])} von ${thousands(m[6])} wöchentlichen Einträgen; alle Wirkstoffe: ${m[7]}). Engpässe bei Wirkstoffen ohne offene Meldung sieht die Rangfolge nicht voraus.` },
  // early_warning/stockup.py, the supplier note as stored before ARC-86
  { re: /Rank (\d+) of (\d+) vital substances this week\. In past weeks, (\d+%) of substances (?:in the top (\d+)|ranked (\d+) to (\d+)|ranked below (\d+) or without a signal) got a new BWL report within six weeks \(all substances: (\d+%)\)\. This ranking works for substances that already have reports; it does not foresee brand-new shortages\.$/y,
    de: (m) => {
      const where = m[4] ? `unter den ersten ${m[4]}` : m[5] ? `auf Rang ${m[5]} bis ${m[6]}` : `unterhalb von Rang ${m[7]} oder ohne Signal`;
      return `Rang ${m[1]} von ${m[2]} lebenswichtigen Wirkstoffen diese Woche. In früheren Wochen erhielten ${m[3]} der Wirkstoffe ${where} innert sechs Wochen eine neue Meldung des BWL (alle Wirkstoffe: ${m[8]}). Diese Rangfolge funktioniert für Wirkstoffe, die schon Meldungen haben; ganz neue Engpässe sieht sie nicht voraus.`;
    } },
  // early_warning/stockup.py, the shelf note
  { re: /(.+): no weekly Swiss series for this wave yet, so no forecast\. Shown for context\.$/y,
    de: (m) => all(cat(m[1]), ": Für diese Welle gibt es noch keine wöchentliche Schweizer Datenreihe, daher keine Prognose. Zur Einordnung gezeigt.") },
  { re: new RegExp(String.raw`(.+): demand about ×${N} over the next two weeks, so your stock lasts about ${N} days instead of ${N}\.$`, "y"),
    de: (m) => all(cat(m[1]), `: Nachfrage in den nächsten zwei Wochen etwa ×${m[2]}, Ihr Vorrat reicht daher etwa ${m[3]} statt ${m[4]} Tage.`) },
  { re: new RegExp(String.raw`(.+): no wave expected to move demand\. Stock lasts about ${N} days\.$`, "y"),
    de: (m) => all(cat(m[1]), `: Keine Welle erwartet, welche die Nachfrage verändert. Der Vorrat reicht etwa ${m[2]} Tage.`) },
  // resolver/tools.py, the forecast's accuracy
  { re: /Backtest on BWL's reports to (\d{4}-\d{2}-\d{2}) \(cross-validation with chemical subgroups kept apart\)\./y,
    de: (m) => all("Backtest mit den Meldungen des BWL bis ", date(m[1]), " (Kreuzvalidierung, chemische Untergruppen getrennt gehalten).") },
  { re: /Tested on BWL's reports to (\d{4}-\d{2}-\d{2}): the reports that were new in that time, each at the first week it was seen \(cross-validation with chemical subgroups kept apart\)\./y,
    de: (m) => all("Geprüft mit den Meldungen des BWL bis ", date(m[1]), ": an den Meldungen, die in dieser Zeit neu waren, jeweils in der ersten Woche, in der sie zu sehen waren (Kreuzvalidierung, chemische Untergruppen getrennt gehalten).") },
  { re: /(\d+) days, (\d+) reports: error score ([\d.]+) for this table, ([\d.]+) for BWL's date read as written and ([\d.]+) for a small model \(Brier score, lower is better\)\./y,
    de: (m) => `${m[1]} Tage, ${m[2]} Meldungen: Fehlerwert ${m[3]} für diese Tabelle, ${m[4]} für das Datum des BWL, wie es dasteht, und ${m[5]} für ein kleines Modell (Brier-Score, tiefer ist besser).` },
  { re: /A small model \(logistic regression\) was also tested; it scored lower at (\d+)(?: and (\d+))? days, on too few reports to replace this table\./y,
    de: (m) => `Ein kleines Modell (logistische Regression) wurde ebenfalls getestet; es erzielte bei ${m[2] ? `${m[1]} und ${m[2]}` : m[1]} Tagen einen tieferen Wert, aber mit zu wenigen Meldungen, um diese Tabelle zu ersetzen.` },
  // resolver/tools.py, the duration model's accuracy as stored before ARC-86
  { re: /(\d+) days, (\S+) reports: Brier ([\d.]+) and AUC ([\d.]+), against ([\d.]+) for a calibrated reading of BWL's own date and ([\d.]+) for the date read as written; the gain over the calibrated date is not significant \(90% interval ([+-][\d.]+) to ([+-][\d.]+)\)\./y,
    de: (m) => `${m[1]} Tage, ${m[2]} Meldungen: Brier ${m[3]} und AUC ${m[4]}, gegenüber ${m[5]} für eine kalibrierte Lesart des BWL-eigenen Datums und ${m[6]} für das Datum, wie es dasteht; der Gewinn gegenüber dem kalibrierten Datum ist nicht signifikant (90-%-Intervall ${m[7]} bis ${m[8]}).` },
  { re: /authorisation number (\S+) or the product name '(.+)'$/y, de: (m) => `Zulassungsnummer ${m[1]} oder Produktname «${m[2]}»` },
  // resolver/rules.py, what the rules changed
  { re: /pack moved to (other_strength_or_form|not_comparable): the register does not show the same strength \((.+) \/ (.+)\)$/y,
    de: (m) => `Packung in den Schritt «${KIND_DE[m[1]]}» verschoben: Das Register zeigt nicht dieselbe Stärke (${m[2]} / ${m[3]})` },
  { re: /pack moved to not_comparable: the register does not show its strength \((.+) \/ (.+)\)$/y,
    de: (m) => `Packung in den Schritt «${KIND_DE.not_comparable}» verschoben: Das Register zeigt ihre Stärke nicht (${m[1]} / ${m[2]})` },
  { re: /step dropped: BAG's order puts it after a Swiss alternative, and this plan has ([a-z_, ]+)$/y,
    de: (m) => {
      const names = m[1].split(", ").map((k) => key(KIND_DE, k));
      return names.some((n) => n === null) ? null
        : `Schritt entfernt: In der Reihenfolge des BAG kommt er nach einer Schweizer Alternative, und dieser Plan hat ${names.map((n) => `«${n}»`).join(", ")}`;
    } },
  { re: /script set to (\S+) \(the plan said (\S+)\)$/y, de: (m) => all("Skript auf «", key(SCRIPT_DE, m[1]), "» gesetzt (der Plan sagte «", key(SCRIPT_DE, m[2]), "»)") },
  { re: /no note needed \(the plan said (\S+)\)$/y, de: (m) => all("keine Notiz nötig (der Plan sagte «", key(PURPOSE_DE, m[1]), "»)") },
  { re: /purpose set to (\S+) \(the plan said (\S+)\); fixed text used$/y,
    de: (m) => all("Zweck auf «", key(PURPOSE_DE, m[1]), "» gesetzt (der Plan sagte «", key(PURPOSE_DE, m[2]), "»); fester Text verwendet") },
];

const FIXED_EN = Object.keys(FIXED).sort((a, b) => b.length - a.length);

/** The German for a text made of the known sentences, one space apart; null if any part is not known. */
export function deText(s: string, month: "short" | "long" = "short"): string | null {
  const go = (pos: number): string[] | null => {
    if (pos === s.length) return [];
    const tries: [number, () => string | null][] = [];
    for (const en of FIXED_EN) if (s.startsWith(en, pos)) tries.push([pos + en.length, () => FIXED[en]]);
    for (const r of RULES) {
      r.re.lastIndex = pos;
      const m = r.re.exec(s);
      if (m) tries.push([pos + m[0].length, () => r.de(m)]);
    }
    for (const [end, de] of tries) {
      if (end !== s.length && s[end] !== " ") continue;
      const rest = go(end === s.length ? end : end + 1);
      if (!rest) continue;
      const g = de();
      if (g !== null) return [g, ...rest];
    }
    return null;
  };
  if (!s) return null;
  monthStyle = month;
  try {
    const parts = go(0);
    return parts ? parts.join(" ") : null;
  } finally {
    monthStyle = "short";
  }
}

/** German if the text is known, else the English as it is. */
const de = (s: string) => (s ? deText(s) ?? s : s);
const deLong = (s: string) => (s ? deText(s, "long") ?? s : s); // the plan page writes long months
const lookup = (table: Record<string, string>) => (s: string) => table[s] ?? s;

// ───────────────────────── the web app's own texts ─────────────────────────

/** Rule R5's detail (lib/rules.ts r5Cap, r5SurgeCap), in German. Unknown wording stays English. */
export function deR5(detail: string): string {
  const basis = (s: string, kase: "dat" | "nom") => {
    const surge = /^(\d+)-day forecast need at ×([\d.]+) for (\d+) days$/.exec(s);
    if (surge) return `${kase === "dat" ? "des prognostizierten" : "der prognostizierte"} Bedarf${kase === "dat" ? "s" : ""} für ${surge[1]} Tage bei ×${surge[2]} während ${surge[3]} Tagen`;
    const plain = /^(\d+)-day need$/.exec(s);
    if (plain) return `${kase === "dat" ? "des Bedarfs" : "der Bedarf"} für ${plain[1]} Tage`;
    return null;
  };
  let m: RegExpExecArray | null;
  if (detail === "no usage given: pharmacist sets quantity") return "kein Verbrauch angegeben: Die Apotheke legt die Menge fest";
  if ((m = /^within (\d+)-day need \((\d+)\)$/.exec(detail))) return `innerhalb des Bedarfs für ${m[1]} Tage (${m[2]})`;
  if ((m = /^capped from (\d+) to (\d+)$/.exec(detail))) return `von ${m[1]} auf ${m[2]} begrenzt`;
  if ((m = /^within (.+) \((\d+), (\d+) on hand\)$/.exec(detail))) {
    const b = basis(m[1], "dat");
    if (b) return `innerhalb ${b} (${m[2]}, ${m[3]} an Lager)`;
  }
  if ((m = /^capped from (\d+) to (\d+): (.+) is (\d+), (\d+) on hand$/.exec(detail))) {
    const b = basis(m[3], "nom");
    if (b) return `von ${m[1]} auf ${m[2]} begrenzt: ${b.charAt(0).toUpperCase()}${b.slice(1)} beträgt ${m[4]}, ${m[5]} an Lager`;
  }
  return detail;
}

const deRule = (r: RuleResult): RuleResult => ({ ...r, detail: deR5(r.detail) });

/** lib/stockup.ts suggest()'s text, in German, from the suggestion's own fields. */
export function deSuggestion(s: Suggestion, it: Pick<StockupItem, "onHand">): Suggestion {
  switch (s.kind) {
    case "blocked":
      return { ...s, text: "Keine Menge: Das BWL meldet diese Packung als knapp. Eine Bestellung käme nicht an und würde nur den verbleibenden Vorrat aufbrauchen." };
    case "none":
      return { ...s, text: "Diese Woche ist keine zusätzliche Bestellung nötig." };
    case "pharmacist":
      return { ...s, rule: deRule(s.rule), text: "Verbrauch unbekannt: Sie legen die Menge fest." };
    case "draft":
      return {
        ...s, rule: deRule(s.rule),
        text: s.units === 0
          ? `Ihr Vorrat deckt den prognostizierten Bedarf für ${s.days} Tage bereits.`
          : `Genug für ${s.days} Tage beim prognostizierten Verbrauch, abzüglich der ${it.onHand ?? 0} Packungen an Lager.`,
      };
  }
}

// ───────────────────────── the pages' data ─────────────────────────

/** The stock-up list with its reasons, notes, suggestions and illness map in German. Quotes and names stay. */
export function localizeStockup(data: Stockup): Stockup {
  const p: RunParams = data.run.params;
  const pathogens = Object.fromEntries(Object.entries(p.illness?.pathogens ?? {}).map(([k, v]) => [k, { ...v, unit: lookup(UNIT_DE)(v.unit) }]));
  return {
    ...data,
    run: {
      ...data.run,
      params: {
        ...p,
        illness: { ...p.illness, pathogens },
        illness_map: (p.illness_map ?? []).map((m) => ({ ...m, wave: lookup(WAVE_DE)(m.wave), medicines: lookup(MEDICINES_DE)(m.medicines) })),
      },
    },
    items: data.items.map((it) => ({
      ...it,
      reasons: it.reasons.map((r) => ({ ...r, text: de(r.text), source_label: lookup(LABEL_DE)(r.source_label) })),
      supplierNote: it.supplierNote && de(it.supplierNote),
      shelfNote: it.shelfNote && de(it.shelfNote),
      suggestion: deSuggestion(it.suggestion, it),
    })),
  };
}

/** The resolver's plan in German: its fixed notes, labels and the rules' log. The quotes stay as they are. */
export function localizePlan(plan: ResolverPlan): ResolverPlan {
  return {
    ...plan,
    ladderNote: deLong(plan.ladderNote),
    bwl: { ...plan.bwl, expectedEndNote: deLong(plan.bwl.expectedEndNote) },
    forecast: plan.forecast && { ...plan.forecast, text: deLong(plan.forecast.text), note: deLong(plan.forecast.note), accuracy: deLong(plan.forecast.accuracy) },
    steps: plan.steps.map((s) => ({
      ...s,
      note: deLong(s.note),
      quotes: s.quotes.map((q) => ({ ...q, where: deLong(q.where) })),
      basis: s.basis.map((q) => ({ ...q, where: deLong(q.where) })),
      manualCheck: s.manualCheck && { ...s.manualCheck, lookFor: deLong(s.manualCheck.lookFor) },
    })),
    prescriberNote: { ...plan.prescriberNote, text: deLong(plan.prescriberNote.text) },
    patientScriptPrecondition: deLong(plan.patientScriptPrecondition),
    manualChecks: plan.manualChecks.map((m) => ({ ...m, lookFor: deLong(m.lookFor), why: deLong(m.why) })),
    narcotic: plan.narcotic && { ...plan.narcotic, note: deLong(plan.narcotic.note) },
  };
}

export function localizePlanPage(page: PlanPage): PlanPage {
  if (page.state !== "ok") return page;
  return { ...page, plan: localizePlan(page.plan), interventions: page.interventions.map((x) => ({ ...x, what: deLong(x.what) })) };
}
