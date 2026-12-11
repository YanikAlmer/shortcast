// Pure helpers for the pack page's live Keenable check (ARC-32). No I/O, so they are unit-tested.
//
// Keenable Fetch with a JSON schema finds the shortage lines on a Pharmaca Fennica page. The model only locates
// them: R1 keeps a line only if its text is on the page word for word, and the dates are read from that verified
// text by regex, never from the model's own fields. Matching to a pack needs both strength and pack size, the same
// rule as pipeline/keenable_history.py (a wrong pack is worse than no observation).

export const RETURN_DATE_SCHEMA = {
  type: "object",
  properties: {
    unavailable: {
      type: "array",
      description: "Packages listed under 'Ei saatavilla' (not available) for the product named in the page title",
      items: {
        type: "object",
        properties: {
          line: { type: "string", description: "The line exactly as written on the page, e.g. '50 mg 100 fol 08.12.2025 - 19.04.2027'" },
          strength: { type: "string", description: "e.g. '50 mg'" },
          pack_size: { type: "string", description: "e.g. '100 fol'" },
        },
        required: ["line", "strength", "pack_size"],
      },
    },
  },
  required: ["unavailable"],
} as const;

export const RETURN_DATE_PROMPT =
  "List every package in the 'Ei saatavilla' (not available) section for the product named in the page title. " +
  "Copy each package line exactly as written, including both dates. Ignore other products listed further down.";

export type ShortLine = { strength: string; size: string; start: string | null; end: string | null; quote: string };

// Groups: 1 description (strength + size), 2 start date, 3 end date (empty when open-ended).
const LINE = /(\d[\d.,]*\s*[a-zµ%]+(?:\/\s*[\d.,]*\s*[a-zµ]+)?\s+.+?)\s+(\d{2}\.\d{2}\.\d{4})\s*-\s*(\d{2}\.\d{2}\.\d{4})?/i;
// Groups: 1 strength, 2 pack size.
const STRENGTH = /^([\d.,]+\s*(?:[a-zµ%]+(?:\/[\d.,]*\s*[a-zµ]+)?)?)\s+(.+)$/i;

const norm = (s: string) => s.replace(/^\s*[-*•]\s*/, "").replace(/\s+/g, " ").trim().toLowerCase();

export function fiDate(s: string | undefined | null): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s ?? "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Read strength, size and dates from one verified line of page text. */
export function readLine(text: string): ShortLine | null {
  const m = LINE.exec(norm(text));
  if (!m) return null;
  const desc = m[1].trim();
  const sm = STRENGTH.exec(desc);
  return {
    strength: (sm?.[1] ?? desc).trim(), size: (sm?.[2] ?? "").trim(),
    start: fiDate(m[2]), end: fiDate(m[3]), quote: text.replace(/^\s*[-*•]\s*/, "").trim(),
  };
}

/** The 'Ei saatavilla' (not available) block: up to the 'Saatavilla' (available) or 'Muut …' (other products) heading. */
export function notAvailableBlock(content: string): string[] {
  const lines = content.split("\n");
  const i = lines.findIndex((l) => l.trim().startsWith("Ei saatavilla"));
  if (i < 0) return [];
  const rest = lines.slice(i + 1);
  const j = rest.findIndex((l) => /^\s*(Saatavilla|Muut\b)/.test(l));
  return j < 0 ? rest.slice(0, 40) : rest.slice(0, j);
}

/** R1: keep a model-found line only if it is a whole line of the not-available block; dates come from that text. */
export function verifyLines(found: { line?: string }[], content: string): { kept: ShortLine[]; rejected: string[] } {
  const block = new Set(notAvailableBlock(content).map(norm));
  const kept: ShortLine[] = [], rejected: string[] = [];
  for (const f of found) {
    const line = (f.line ?? "").trim();
    const parsed = line && block.has(norm(line)) ? readLine(line) : null;
    if (parsed) kept.push(parsed);
    else rejected.push(line);
  }
  return { kept, rejected };
}

/** Fallback when the schema answer fails: the bulleted lines of the not-available block. */
export function parseBlock(content: string): ShortLine[] {
  return notAvailableBlock(content).filter((l) => /^\s*[-*•]\s+/.test(l)).map(readLine).filter((l): l is ShortLine => !!l);
}

const nums = (s: string | null | undefined) =>
  ((s ?? "").match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) => String(parseFloat(x.replace(",", "."))));

/** Strength and pack size must both match (pack_index size_text against the page's size). */
export function matchesPack(line: Pick<ShortLine, "strength" | "size">, pack: { strength: string | null; size_text: string | null }): boolean {
  const s = nums(pack.strength)[0];
  if (!s || s !== nums(line.strength)[0]) return false;
  const have = nums(pack.size_text), want = nums(line.size);
  return have.length > 0 && want.length > 0 && have.every((n, k) => want[k] === n);
}
