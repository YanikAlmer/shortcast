// The ladder's words in the page's language (ARC-138). lib/rules.ts writes English, and saved plans keep that
// English (saved_plan.ladder), so the page translates the known texts when it renders them. A text it does not
// know, such as a newer rule label, is shown in English as before. The rule details (badge tooltips), the legal
// basis of steps 1 to 3 and the prescriber note stay as lib/rules.ts writes them.

import { fill } from "./i18n";
import { MANUAL_57F_CHECKS } from "./rules";

export type LadderWordKey =
  | "s1Title" | "s2Title" | "s3Title" | "s4Title" | "who1" | "who2" | "who3" | "who4" | "basis4" | "noGroup" | "foreign"
  | "citation" | "official" | "valid" | "sameMolecule" | "available" | "national" | "notNarcotic" | "notPkv" | "notSp"
  | "sameRoute" | "formMissing" | "otherRelease" | "preservative" | "strengthMissing" | "otherRatio" | "otherConc"
  | "otherStrength" | "sameDosing" | "specialPermit" | "prescriberOnly" | "antiHoarding" | "untrusted"
  | "m1" | "m2" | "m3" | "m4" | "m5" | "m6" | "m7" | "m8" | "m9" | "m10";

export type LadderWords = Record<LadderWordKey | "marketingEnded" | "shortUntil" | "leaves", string>;

// The English texts as lib/rules.ts writes them.
const KEY_OF: Record<string, LadderWordKey> = {
  "Interchangeable product": "s1Title",
  "Same medicine, other strength, form or pack": "s2Title",
  "Import under special permit": "s3Title",
  "Different medicine": "s4Title",
  "Pharmacist": "who1",
  "Pharmacist, only under 57 f §": "who2",
  "Prescriber + Fimea": "who3",
  "Prescriber only (R10)": "who4",
  "Quoted from official guidance only. Never dispensed by us.": "basis4",
  "This product has no substitution group.": "noGroup",
  "Other regulators' official rules for this substance are shown for context; they do not apply in Finland.": "foreign",
  "Citation": "citation",
  "Official source": "official",
  "Valid today": "valid",
  "Same molecule": "sameMolecule",
  "Available": "available",
  "National shortage": "national",
  "Not a narcotic": "notNarcotic",
  "Not PKV": "notPkv",
  "Not special-permit": "notSp",
  "Same route": "sameRoute",
  "Form not on file": "formMissing",
  "Other release type": "otherRelease",
  "Preservative not ruled out": "preservative",
  "Strength not on file": "strengthMissing",
  "Other ratio": "otherRatio",
  "Other concentration": "otherConc",
  "Other strength": "otherStrength",
  "Same strength and release": "sameDosing",
  "Special permit": "specialPermit",
  "Prescriber-only step": "prescriberOnly",
  "Anti-hoarding cap": "antiHoarding",
  "Untrusted page": "untrusted",
  "Prescriber did not forbid substitution": "m1",
  "Patient accepts the swap (they may refuse)": "m2",
  [MANUAL_57F_CHECKS[0]]: "m3",
  [MANUAL_57F_CHECKS[1]]: "m4",
  [MANUAL_57F_CHECKS[2]]: "m5",
  [MANUAL_57F_CHECKS[3]]: "m6",
  [MANUAL_57F_CHECKS[4]]: "m7",
  [MANUAL_57F_CHECKS[5]]: "m8",
  "Prescriber justifies the special permit": "m9",
  "Apply to Fimea before dispensing": "m10",
};

// Labels with a date in them (lib/rules.ts `availability`).
const WITH_DATE: [RegExp, "marketingEnded" | "shortUntil" | "leaves"][] = [
  [/^Marketing ended (.+)$/, "marketingEnded"],
  [/^Short until (.+)$/, "shortUntil"],
  [/^Leaves the market (.+)$/, "leaves"],
];

/** One ladder text in the page's language; English when the text is not known. */
export function ladderText(words: LadderWords, english: string): string {
  const key = KEY_OF[english];
  if (key) return words[key];
  for (const [pattern, k] of WITH_DATE) {
    const m = pattern.exec(english);
    if (m) return fill(words[k], { date: m[1] });
  }
  return english;
}
