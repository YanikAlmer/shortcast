// Which web reports belong on a pack, and what to call the tie (ARC-125).
//
// The pipeline ties a report to every Finnish product with the same active substance (signal_product.match_on is
// "substance", or "substance+company" when the company's first word is in the marketing authorisation holder). So a
// US notice about a moxifloxacin infusion bag was listed on the moxifloxacin tablets. The report's own product text
// often says what it is about. Two things are read from it here:
//   1. the route: text that names an injection or infusion does not belong on a pack taken by mouth, and the reverse;
//   2. the label: same substance and company, same substance, or same substance but another product.
// The rule is cautious. Text that names no form, or both, leaves the report on the pack with its label.

// The patterns are sources, not RegExp objects: the same text runs in Postgres (`~*`, lib/data.ts) and in
// JavaScript (`new RegExp(src, "i")`), so they use only what both read the same way: no \b, no lookarounds.
const word = (alternatives: string) => `(^|[^a-z])(${alternatives})`;

/** Product text that names an injection or infusion: "inj. sol. i.v. vial", "Infusionslösung", "solution injectable". */
export const PARENTERAL_TEXT = word(
  "inje[ck]t|injic|inyect|iniett|iniez|infus|infuus|infund|perfus|intraven|intramus|subcutan|parenteral"
  + "|vials?($|[^a-z])|ampoules?($|[^a-z])|ampul|durchst|syringe|(fertig)?spritze|fertiginj|seringue|siringa|pre-?filled"
  + "|inj($|[^a-z])|inf($|[^a-z])|perf($|[^a-z])|amp($|[^a-z])|iv($|[^a-z])|i\\.v\\.|i\\.m\\.|s\\.c\\.");

/** Product text that names a medicine taken by mouth: "film-coat. tabl.", "Hartkapseln", "comprimé pelliculé", "oral solution". */
export const ORAL_TEXT = word(
  "(film|retard|depot|kau|schmelz|brause|lutsch)?tabl|tabs?($|[^a-z])|tbl($|[^a-z])|comprim|compress[ae]($|[^a-z])"
  + "|(hart|weich)?kaps|caps($|[^a-z]|ul)|c[aá]psula|cps($|[^a-z])|g[eé]lule|(per)?oral|film-?coat|filmomh|filmdrag|pellicul"
  + "|gastro-?resist|orodisp|einnehmen|buvable|syrup|sirop|drag[eé]e");

// Fimea's own words (pack_index.route and pack_index.form). 5,602 of 18,373 packs have no route, so the form decides
// for those. The injected forms are the ones the landing page already leaves out.
/** pack_index.route of a pack taken by mouth. */
export const ORAL_ROUTE = "Suun kautta";
/** pack_index.form of a tablet, capsule or oral liquid, for a pack with no route. */
export const ORAL_FORM = "(tabletti|kapseli|oraali)";
/** pack_index.form of an injection or infusion. */
export const PARENTERAL_FORM = "(injektio|infuusio)";

export type Route = "oral" | "parenteral";

const has = (src: string, text: string | null | undefined) => !!text && new RegExp(src, "i").test(text);

/** The route a report's product text names, or null when it names none or both. */
export function textRoute(productText: string | null | undefined): Route | null {
  const parenteral = has(PARENTERAL_TEXT, productText), oral = has(ORAL_TEXT, productText);
  return parenteral === oral ? null : parenteral ? "parenteral" : "oral";
}

/** The route of a pack from the register, or null for anything that is neither (eye drops, inhalers, creams). */
export function packRoute(pack: { route: string | null; form: string | null }): Route | null {
  if (has(PARENTERAL_FORM, pack.form)) return "parenteral";
  if (pack.route === ORAL_ROUTE || (pack.route == null && has(ORAL_FORM, pack.form))) return "oral";
  return null;
}

/** True when the report clearly names another route than the pack's: an injection against tablets, or the reverse. */
export function otherRoute(productText: string | null | undefined, pack: { route: string | null; form: string | null }): boolean {
  const text = textRoute(productText), own = packRoute(pack);
  return text !== null && own !== null && text !== own;
}

export type MatchKind = "company" | "substance" | "other";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const asWord = (s: string, text: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(s)}($|[^\\p{L}\\p{N}])`, "iu").test(text);

/**
 * What ties a report to a pack, for the label beside it.
 *   company    the substance and the company match (match_on "substance+company")
 *   other      only the substance matches, and the report names a product or company that is not this pack's
 *   substance  only the substance matches, and the report names no product, or names this pack's own name
 */
export function matchKind(
  s: { match_on: string; product_text: string | null; company: string | null; substance_text: string | null },
  packName: string,
): MatchKind {
  if (s.match_on === "substance+company") return "company";
  if (!s.product_text) return s.company ? "other" : "substance";
  const name = packName.trim(), first = name.split(/\s+/)[0] ?? "";
  if (name && asWord(name, s.product_text)) return "substance";
  // A brand ("Adempas") names the product on its own. A generic's first word is the substance ("Moxifloxacin
  // Krka"), which every report on that substance carries, so it proves nothing.
  const generic = (s.substance_text ?? "").toLowerCase().includes(first.toLowerCase().slice(0, 5));
  return first.length >= 4 && !generic && asWord(first, s.product_text) ? "substance" : "other";
}
