// Demand surge: will this pharmacy's own shelf run out before the next delivery?
// Pure functions, no I/O. The illness ratios come from pipeline/forecast_surge.py (THL via Keenable,
// walk-forward backtested); the stock and usage are the pharmacist's own numbers.
// Draft only (R7): nothing here places an order, and no category ever suggests a different medicine (R10).

import { r5SurgeCap, type RuleResult } from "./rules";

export type Pathogen = "flu" | "rsv" | "covid" | "rhino" | "mycoplasma";
export type Category = "fever_pain" | "kids_fever" | "cough_cold" | "flu_antiviral" | "macrolide" | "other";

// elasticity: how strongly the category's sales follow respiratory illness. mix: which pathogens drive it.
// Measured against Kela's weekly pharmacy purchases where Kela has the ATC group (prescription only);
// OTC demand is not in Kela's data, so those numbers stay assumptions until a pharmacy's own sales replace them.
export const CATEGORIES: Record<Category, { label: string; elasticity: number; mix: Partial<Record<Pathogen, number>>; source: string }> = {
  fever_pain: { label: "Fever and pain", elasticity: 0.5, mix: { flu: 0.5, covid: 0.3, rsv: 0.2 },
    source: "assumed for OTC packs; Kela measures only 0.06 for prescription paracetamol and ibuprofen (mostly chronic use)" },
  kids_fever: { label: "Children's fever medicine", elasticity: 0.8, mix: { rsv: 0.5, flu: 0.5 }, source: "assumed (OTC, not in Kela's data)" },
  cough_cold: { label: "Cough, throat and nasal", elasticity: 0.8, mix: { rhino: 0.4, flu: 0.3, covid: 0.3 }, source: "assumed (mostly OTC, not in Kela's data)" },
  flu_antiviral: { label: "Influenza antiviral", elasticity: 1.0, mix: { flu: 1.0 }, source: "assumed (oseltamivir is suppressed in Kela's data: under 10 buyers in some weeks)" },
  macrolide: { label: "Macrolide antibiotic", elasticity: 0.17, mix: { mycoplasma: 1.0 },
    source: "measured weak: Kela J01FA vs the mycoplasma forecast, beta 0.17; that forecast is unvalidated and held flat" },
  other: { label: "Not illness-driven", elasticity: 0, mix: {}, source: "none" },
};

const CHILD_FORM = /suspens|oraaliliuos|oral solution|peräpuikko|suppositor|siirappi|syrup|drops|tipat/i;

export function categoryFor(atc: string | null, form: string | null): Category {
  const a = (atc ?? "").toUpperCase();
  if (a.startsWith("N02BE") || a.startsWith("M01AE01") || a.startsWith("N02BA01"))
    return CHILD_FORM.test(form ?? "") ? "kids_fever" : "fever_pain";
  if (a.startsWith("J05AH")) return "flu_antiviral";
  if (a.startsWith("R05") || a.startsWith("R01") || a.startsWith("R02")) return "cough_cold";
  if (a.startsWith("J01FA")) return "macrolide";
  return "other";
}

export type Driver = { pathogen: Pathogen; weight: number; ratio: number };

/** Demand next two weeks / normal, from the ratios that move stock (ratio_used). Never below 0.5. */
export function uplift(category: Category, ratios: Partial<Record<Pathogen, number>>): { uplift: number; drivers: Driver[] } {
  const c = CATEGORIES[category];
  const mix = (Object.entries(c.mix) as [Pathogen, number][]).filter(([p]) => ratios[p] != null);
  if (!mix.length || !c.elasticity) return { uplift: 1, drivers: [] };
  const total = mix.reduce((s, [, w]) => s + w, 0);
  const illness = mix.reduce((s, [p, w]) => s + w * ratios[p]!, 0) / total;
  const u = Math.max(0.5, 1 + c.elasticity * (illness - 1));
  return { uplift: round(u), drivers: mix.map(([p, w]) => ({ pathogen: p, weight: round(w / total), ratio: ratios[p]! })) };
}

type WaveRow = { pathogen: Pathogen; ratio_used: number; forecast_end: Date | string };
const day = (d: Date | string) => (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10));

/**
 * The ratios that move stock, from the national rows of one illness run. A run whose window ended before `today`
 * says nothing about the coming two weeks: it gives no ratios, so sell-out falls back to the usual rate.
 */
export function waveRatios(national: WaveRow[], today: string): { ratios: Partial<Record<Pathogen, number>>; stale: boolean } {
  const end = national.reduce<string | null>((m, r) => (m == null || day(r.forecast_end) > m ? day(r.forecast_end) : m), null);
  const stale = end != null && end < today;
  return { ratios: stale ? {} : Object.fromEntries(national.map((r) => [r.pathogen, r.ratio_used])), stale };
}

/** What the wave card prints for one pathogen: the ratio that is used, and the prediction only when it was not used. */
export function waveFigure(r: { predicted_ratio: number; ratio_used: number }): { used: string; predicted: string | null } {
  const used = r.ratio_used.toFixed(2), predicted = r.predicted_ratio.toFixed(2);
  return { used, predicted: predicted === used ? null : predicted };
}

export const HORIZON_DAYS = 14; // the illness forecast covers the next two weeks
export const LEAD_DAYS = 2;     // order to shelf through the wholesaler, weekends included
export const REVIEW_DAYS = 7;   // the pharmacy reviews orders at least weekly
export const SAFETY_DAYS = 3;

export type Status = "order now" | "order this week" | "ok" | "short at supplier";

export type SellOut = {
  category: Category;
  uplift: number;
  drivers: Driver[];
  coverDays: number;          // with the forecast surge
  coverDaysNormal: number;    // if sales stayed at the usual rate
  selloutDate: string;
  selloutDateNormal: string;
  orderBy: string;            // last day to order so it arrives in time (today if already late)
  status: Status;
  suggestedQty: number;       // draft for the pharmacist (R7), after the R5 cap
  cap: RuleResult;
  rationale: string;
};

export function sellOut(input: {
  onHand: number | null; monthlyUnits: number | null; atc: string | null; form: string | null;
  shortageActive: boolean | null; ratios: Partial<Record<Pathogen, number>>; today: string; leadDays?: number;
}): SellOut | null {
  const { onHand, monthlyUnits, today } = input;
  if (onHand == null || !monthlyUnits || monthlyUnits <= 0) return null;
  const lead = input.leadDays ?? LEAD_DAYS;
  const category = categoryFor(input.atc, input.form);
  const { uplift: u, drivers } = uplift(category, input.ratios);
  const dailyNormal = monthlyUnits / 30;
  // The surge lasts the forecast window; after it, sales return to normal.
  const cover = coverWithSurge(onHand, dailyNormal, u);
  const coverNormal = onHand / dailyNormal;
  const orderByDays = Math.max(0, Math.floor(cover - lead - SAFETY_DAYS));

  let status: Status;
  if (input.shortageActive) status = "short at supplier";      // an order would not arrive: use the alternatives ladder
  else if (cover - lead - SAFETY_DAYS < 1) status = "order now";
  else if (cover <= lead + REVIEW_DAYS + SAFETY_DAYS) status = "order this week";
  else status = "ok";

  const need = demand(dailyNormal, u, lead + HORIZON_DAYS + SAFETY_DAYS) - onHand;
  const requested = status === "order now" || status === "order this week" ? Math.max(0, Math.ceil(need)) : 0;
  const { allowed, rule } = r5SurgeCap(requested, monthlyUnits, u, onHand);

  const label = CATEGORIES[category].label.toLowerCase();
  const rationale = status === "short at supplier"
    ? `Short at the supplier: an order would not arrive. Stock lasts ${fmt(cover)} days${u > 1 ? ` at ×${u} demand` : ""}; run the alternatives ladder.`
    : u > 1
      ? `${CATEGORIES[category].label}: demand ×${u} over the next two weeks, so stock lasts ${fmt(cover)} days instead of ${fmt(coverNormal)}.`
      : `${category === "other" ? "Not illness-driven" : `No surge expected for ${label}`}: stock lasts ${fmt(cover)} days at the usual rate.`;

  return {
    category, uplift: u, drivers,
    coverDays: round(cover, 1), coverDaysNormal: round(coverNormal, 1),
    selloutDate: addDays(today, Math.floor(cover)), selloutDateNormal: addDays(today, Math.floor(coverNormal)),
    orderBy: addDays(today, orderByDays), status, suggestedQty: allowed, cap: rule, rationale,
  };
}

/** Units sold over `days` when the first HORIZON_DAYS run at `u` times the normal rate. */
function demand(dailyNormal: number, u: number, days: number): number {
  const surge = Math.min(days, HORIZON_DAYS);
  return dailyNormal * (surge * u + (days - surge));
}

/** Days until `onHand` is used up when the next HORIZON_DAYS run at `u` times the normal rate. */
function coverWithSurge(onHand: number, dailyNormal: number, u: number): number {
  const inSurge = dailyNormal * u * HORIZON_DAYS;
  return onHand <= inSurge ? onHand / (dailyNormal * u) : HORIZON_DAYS + (onHand - inSurge) / dailyNormal;
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const round = (x: number, digits = 2) => Math.round(x * 10 ** digits) / 10 ** digits;
const fmt = (x: number) => (x >= 10 ? String(Math.round(x)) : x.toFixed(1));

// THL wellbeing services county for a pharmacy's city (same table as pipeline/forecast_surge.py).
const COUNTY: Record<string, string> = {
  helsinki: "City of Helsinki", helsingfors: "City of Helsinki",
  ...Object.fromEntries(["espoo", "esbo", "kauniainen", "grankulla", "lohja", "kirkkonummi", "vihti", "siuntio", "inkoo", "raasepori", "hanko", "karkkila"].map((c) => [c, "West Uusimaa"])),
  ...Object.fromEntries(["vantaa", "vanda", "kerava"].map((c) => [c, "Vantaa and Kerava"])),
  ...Object.fromEntries(["järvenpää", "tuusula", "nurmijärvi", "hyvinkää", "mäntsälä", "pornainen"].map((c) => [c, "Central Uusimaa"])),
  ...Object.fromEntries(["porvoo", "borgå", "sipoo", "loviisa"].map((c) => [c, "East Uusimaa"])),
  ...Object.fromEntries(["turku", "åbo", "salo", "kaarina", "raisio", "naantali"].map((c) => [c, "Southwest Finland"])),
  ...Object.fromEntries(["tampere", "nokia", "ylöjärvi", "kangasala", "lempäälä"].map((c) => [c, "Pirkanmaa"])),
  oulu: "North Ostrobothnia", jyväskylä: "Central Finland", kuopio: "North Savo", lahti: "Päijät-Häme", pori: "Satakunta",
  joensuu: "North Karelia", lappeenranta: "South Karelia", vaasa: "Ostrobothnia", kotka: "Kymenlaakso", kouvola: "Kymenlaakso",
  seinäjoki: "South Ostrobothnia", rovaniemi: "Lapland", hämeenlinna: "Kanta-Häme", mikkeli: "South Savo", kajaani: "Kainuu",
  kokkola: "Central Ostrobothnia", mariehamn: "Åland", maarianhamina: "Åland",
};

export const countyFor = (city: string | null) => (city ? COUNTY[city.trim().toLowerCase()] ?? null : null);
