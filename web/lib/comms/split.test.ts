// ARC-71: a briefing too long for one WhatsApp message goes out as two messages of whole
// sentences instead of being replaced by the hand-off line. Never cut inside a sentence.

import { describe, expect, it } from "vitest";
import { REPLY_LIMIT, sentencesOf, splitReply } from "./guard";

// Real replies from the eval logs that R13 held back for length alone (ARC-66 English subset, German run).
const EN_648 =
  "Thanks for confirming. This is about your Ketipinor Depot 300 mg prolonged-release tablets, which are in a national shortage. The supplier now says they'll be back on 15 February 2027 (already moved from 31 December 2026), but the pharmacy realistically expects around April 2027, and that date could still change. We have none on the shelf today, but we do have Quetiapin Accord Depot 300 mg, which has the same active ingredient, strength and form from another manufacturer. The pharmacist can give it to you on your current prescription if they agree it's right for you. Would you like to come in this week, or have our pharmacist call you back?";
const DE_DATES =
  "Danke. Es geht um Ihr Ketipinor Depot 300 mg Retardtabletten, das landesweit knapp ist. Der Lieferant hat das Lieferdatum bereits vom 31. Dezember 2026 auf den 15. Februar 2027 verschoben. Realistisch rechnen wir mit etwa April 2027. Wir haben Quetiapin Accord Depot 300 mg an Lager, mit demselben Wirkstoff, z.B. für die nächste Packung.";

describe("sentencesOf", () => {
  it("splits English sentences, also after a year", () => {
    const s = sentencesOf(EN_648);
    expect(s).toHaveLength(6);
    expect(s[2]).toMatch(/^The supplier now says .* could still change\.$/);
  });

  it("does not split in a German date, after an abbreviation or inside brackets", () => {
    const s = sentencesOf(DE_DATES);
    expect(s).toContain("Der Lieferant hat das Lieferdatum bereits vom 31. Dezember 2026 auf den 15. Februar 2027 verschoben.");
    expect(s.at(-1)).toBe("Wir haben Quetiapin Accord Depot 300 mg an Lager, mit demselben Wirkstoff, z.B. für die nächste Packung.");
    expect(sentencesOf("It is short (until Feb. 2027. Maybe later.) Ask us.")).toEqual(["It is short (until Feb. 2027. Maybe later.) Ask us."]);
    expect(sentencesOf("Take e.g. Panadol. Then call.")).toEqual(["Take e.g. Panadol.", "Then call."]);
  });

  it("does not split after a German ordinal or a dose abbreviation (ARC-71 review)", () => {
    expect(sentencesOf("Ihr Medikament ist in der 2. Woche wieder lieferbar. Die 1. Packung liegt bereit. Passt das?")).toEqual([
      "Ihr Medikament ist in der 2. Woche wieder lieferbar.", "Die 1. Packung liegt bereit.", "Passt das?",
    ]);
    expect(sentencesOf("Die Packung enthält max. 30 Tabletten. Sollen wir zurückrufen?")).toEqual(["Die Packung enthält max. 30 Tabletten.", "Sollen wir zurückrufen?"]);
    // A year or an amount with its unit still ends a sentence.
    expect(sentencesOf("It is expected back on 15 February 2027. We have Co-Amoxi 1 g. Shall we set it aside?")).toHaveLength(3);
  });

  it("does not split before a lower-case word", () => {
    expect(sentencesOf("It costs 3.50 euros. ok then")).toEqual(["It costs 3.50 euros. ok then"]);
    expect(sentencesOf("Sie sagte „Es ist knapp.“ Dann kam es. Gut.")).toEqual(["Sie sagte „Es ist knapp.“ Dann kam es.", "Gut."]);
  });
});

describe("splitReply", () => {
  it("sends a 648-character briefing as two messages of whole sentences, each within 600", () => {
    const parts = splitReply(EN_648, REPLY_LIMIT.en)!;
    expect(parts).toHaveLength(2);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(600);
    expect(parts.join(" ")).toBe(sentencesOf(EN_648).join(" "));
    // Every medicine name and dose stays whole in one message.
    for (const whole of ["Ketipinor Depot 300 mg", "Quetiapin Accord Depot 300 mg", "15 February 2027", "31 December 2026"]) {
      expect(parts.some((p) => p.includes(whole))).toBe(true);
    }
  });

  it("leaves room for the introduction put before the first message", () => {
    const parts = splitReply(EN_648, 600, 60)!;
    expect(parts[0].length).toBeLessThanOrEqual(540);
  });

  it("keeps a short reply as one message", () => {
    expect(splitReply("Yes, it is in stock.", 600)).toEqual(["Yes, it is in stock."]);
  });

  it("gives up when one sentence alone is over the limit", () => {
    expect(splitReply(`Short. ${"word ".repeat(130).trim()}.`, 600)).toBeNull();
  });

  it("gives up when it would take more than two messages", () => {
    const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} is here and it is fine.`).join(" ");
    expect(long.length).toBeGreaterThan(1200);
    expect(splitReply(long, 600)).toBeNull();
  });
});
