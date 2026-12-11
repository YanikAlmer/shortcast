// The register lookup's rules that need no database: shared by the landing page, /app/find and the top-bar finder.

/** Shorter terms are not searched: one letter would match most of the register. */
export const MIN_TERM = 2;
/** At most this many packs come back; the true number of matches is counted beside them. */
export const SEARCH_LIMIT = 30;

/** Makes %, _ and \ in a typed term literal for ILIKE, whose default escape character is the backslash. */
export const likeEscape = (term: string) => term.replace(/[\\%_]/g, "\\$&");

export type SearchTerm = {
  /** The trimmed term as typed, matched as before. */
  text: string;
  /** The VNR to look up: a 4 or 5 digit term with its leading zeros put back, since VNRs are six digits. */
  vnr: string;
  /** "Burana 400": the name or substance, and a regex for the strength column, which starts with the number. */
  strength: { base: string; re: string } | null;
};

// A trailing number, with an optional unit, after a name of at least MIN_TERM characters.
const TRAILING_STRENGTH = /^(.*\S)\s+(\d+(?:[.,]\d+)?)\s*(?:mg|g|µg|mikrog|mcg)?$/i;

/** Reads a typed lookup term, or null when it is too short to search. */
export function parseTerm(q: string): SearchTerm | null {
  const text = q.trim();
  if (text.length < MIN_TERM) return null;
  const vnr = /^\d{4,5}$/.test(text) ? text.padStart(6, "0") : text;
  const m = TRAILING_STRENGTH.exec(text);
  // The register writes decimals with a point; a whole-number match keeps "5" from finding "50 mg" or "2.5 mg".
  const strength = m && m[1].trim().length >= MIN_TERM
    ? { base: m[1].trim(), re: `^\\s*${m[2].replace(/[.,]/, "\\.")}([^0-9.]|$)` }
    : null;
  return { text, vnr, strength };
}

/** The line above the landing page's lookup results: too short, nothing, one pack or many. */
export function lookupStatus(
  t: { lookupTooShort: string; lookupNone: string; lookupFound: string; lookupFoundOne: string },
  q: string, total: number,
): { text: string; vars: Record<string, string | number> } {
  if (q.trim().length < MIN_TERM) return { text: t.lookupTooShort, vars: {} };
  if (total === 0) return { text: t.lookupNone, vars: { q } };
  return { text: total === 1 ? t.lookupFoundOne : t.lookupFound, vars: { n: total, q } };
}
