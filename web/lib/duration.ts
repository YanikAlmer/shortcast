// What to do about a supplier shortage, decided by how long it will realistically last (ARC-33).
// A rule, not a model: the slip forecast (predict/) supplies the realistic return date, this maps it to
// an action. Same buckets as predict/estimator.py and ladder/plan.py: short <= 30 days, medium <= 90, long > 90.
// "Who to contact": opted-in patients (Opted-in patients panel, ARC-12) plus a refill filter the pharmacist runs in their own system.

import { fill } from "./i18n";

export type Bucket = "short" | "medium" | "long";
// Past the return date and still listed: no bucket, since nobody knows how long it runs on (ARC-117).
export type State = Bucket | "overdue";

export type DurationAction = {
  bucket: State;
  daysLeft: number; // 0 when overdue
  daysPast: number; // days since the return date; 0 unless overdue
  backBy: string; // realistic return date (YYYY-MM-DD)
  title: string;
  steps: string[];
  contact: string;
  hedge: string | null; // set when the slip is uncertain and would move the shortage into a longer bucket
  hedgeTo: { p: number; date: string; bucket: Bucket } | null; // the hedge's parts, for the page's own words
};

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const ORDER: Bucket[] = ["short", "medium", "long"];

export function bucketOf(daysLeft: number): Bucket {
  return daysLeft <= 30 ? "short" : daysLeft <= 90 ? "medium" : "long";
}

const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function durationAction(input: {
  today: string;
  officialEnd: string;
  predictedEnd: string | null; // realistic end from the slip forecast; the official end when no slip is called
  probability: number | null;
  endIfSlips?: string | null;
}): DurationAction {
  const backBy = input.predictedEnd ?? input.officialEnd;
  const left = days(input.today, backBy);
  const daysLeft = Math.max(0, left), daysPast = Math.max(0, -left);
  const bucket: State = left < 0 ? "overdue" : bucketOf(daysLeft);
  const when = fmt(backBy);
  const contact = bucket === "overdue"
    ? "Patients whose next refill falls in the coming weeks. Tell the ones listed under Opted-in patients below. For the rest, run this refill filter in your pharmacy system."
    : `Patients whose next refill falls before ${when}. Tell the ones listed under Opted-in patients below. For the rest, run this refill filter in your pharmacy system.`;

  const ACTIONS: Record<State, { title: string; steps: string[] }> = {
    short: {
      title: "Bridge the gap",
      steps: [
        `Keep the remaining packs for patients who run out before ${when}.`,
        "Dispense smaller quantities until it is back; no prescriber contact needed.",
      ],
    },
    medium: {
      title: "Switch within the rules",
      steps: [
        "Offer an interchangeable product or another pack size (alternatives plan below, steps 1–2).",
        `Tell regular patients it is expected back around ${when}.`,
      ],
    },
    long: {
      title: "Plan for the long run",
      steps: [
        "Interchangeable products first, where any are in stock (alternatives plan below).",
        `Patients will need refills before ${when}: start the prescriber note now for those who need a different strength or medicine.`,
      ],
    },
    overdue: {
      title: "Past the announced date and still listed",
      steps: [
        `It was due back on ${when} and is still on Fimea's shortage list. A shortage past its date often runs late, so do not plan on a return date.`,
        "Interchangeable products first, where any are in stock (alternatives plan below). Start the prescriber note now for patients who cannot wait.",
      ],
    },
  };

  let hedge: string | null = null;
  let hedgeTo: DurationAction["hedgeTo"] = null;
  const p = input.probability ?? 0;
  if (bucket !== "overdue" && input.endIfSlips && p >= 0.35 && p < 0.5) {
    const ifSlips = bucketOf(Math.max(0, days(input.today, input.endIfSlips)));
    if (ORDER.indexOf(ifSlips) > ORDER.indexOf(bucket)) {
      hedge = `${Math.round(p * 100)}% chance it slips to about ${fmt(input.endIfSlips)}, which would make it a ${ifSlips} shortage. Prepare for that too.`;
      hedgeTo = { p, date: input.endIfSlips, bucket: ifSlips };
    }
  }
  return { bucket, daysLeft, daysPast, backBy, ...ACTIONS[bucket], contact, hedge, hedgeTo };
}

/** The page's words for the action (lib/i18n.ts `w.med.dur`). The English above stays for tests and logs. */
export type DurationWords = Record<
  | "shortTitle" | "short1" | "short2" | "mediumTitle" | "medium1" | "medium2" | "longTitle" | "long1" | "long2"
  | "overdueTitle" | "overdue1" | "overdue2" | "contact" | "contactOverdue" | "hedgeMedium" | "hedgeLong", string>;

/** The action in the page's language (ARC-138): the same rule, the same dates, written from `words`. */
export function durationText(words: DurationWords, a: DurationAction, locale: string): { title: string; steps: string[]; contact: string; hedge: string | null } {
  const date = (iso: string) => new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const when = date(a.backBy);
  const b = a.bucket;
  const hedge = a.hedgeTo && a.hedgeTo.bucket !== "short"
    ? fill(a.hedgeTo.bucket === "medium" ? words.hedgeMedium : words.hedgeLong, { p: Math.round(a.hedgeTo.p * 100), date: date(a.hedgeTo.date) })
    : null;
  return {
    title: words[`${b}Title`],
    steps: [fill(words[`${b}1`], { when }), fill(words[`${b}2`], { when })],
    contact: b === "overdue" ? words.contactOverdue : fill(words.contact, { when }),
    hedge,
  };
}
