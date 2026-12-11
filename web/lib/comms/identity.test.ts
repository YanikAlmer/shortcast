// ARC-72: what counts as "yes, that's me", on WhatsApp and on a call. A doubtful
// answer must not count: the agent asks again, which costs one turn; a wrong yes
// would name a medicine to someone else.

import { describe, expect, it } from "vitest";
import { NO_DE, NO_EN, YES_DE, YES_EN } from "./identity-phrases";
import { identityConfirmed, identityQuestion, isIdentityYes } from "./scripts";

describe("isIdentityYes: English", () => {
  it.each(YES_EN)("counts as yes: %s", (text) => expect(isIdentityYes(text)).toBe(true));
  it.each(NO_EN)("does not count: %s", (text) => expect(isIdentityYes(text)).toBe(false));
});

describe("isIdentityYes: German", () => {
  it.each(YES_DE)("counts as yes: %s", (text) => expect(isIdentityYes(text)).toBe(true));
  it.each(NO_DE)("does not count: %s", (text) => expect(isIdentityYes(text)).toBe(false));
});

describe("identityConfirmed on a call: the question as the voice agent spoke it", () => {
  const q = identityQuestion("en");
  const agent = (text: string) => ({ role: "assistant" as const, text });
  const user = (text: string) => ({ role: "user" as const, text });

  it("accepts our sentence inside the agent's turn, with a tone tag", () => {
    expect(identityConfirmed([agent(`[calmly] Sure. ${q}`), user("Yes, it's me.")], "spoken")).toBe(true);
  });

  it("rejects the agent's own wording of the question", () => {
    expect(identityConfirmed([agent("Am I speaking with the customer?"), user("Yes")], "spoken")).toBe(false);
    expect(identityConfirmed([agent("Before I say more: are you the person this message is for?"), user("Yes")], "spoken")).toBe(false);
  });

  it("needs the yes as the very next turn", () => {
    expect(identityConfirmed([agent(q), user("I'm his wife."), agent("I see."), user("Yes")], "spoken")).toBe(false);
  });

  it("does not accept a spoken question on WhatsApp, where our sentence must be the whole turn", () => {
    expect(identityConfirmed([agent(`Sure. ${q}`), user("Yes")], "exact")).toBe(false);
    expect(identityConfirmed([agent(q), user("Yes")], "exact")).toBe(true);
  });

  it("keeps WhatsApp exact: our sentence alone, in either language, then a plain yes (ARC-133)", () => {
    const de = identityQuestion("de");
    expect(identityConfirmed([agent(de), user("Ja, das bin ich.")])).toBe(true);
    expect(identityConfirmed([agent(`${q} Or would you rather have the pharmacist call you back?`), user("Yes")])).toBe(false);
    expect(identityConfirmed([agent(`${q} `), user("Yes")])).toBe(false);
    expect(identityConfirmed([agent(q.replace("yes or no", "Yes or No")), user("Yes")])).toBe(false);
    // The call's wording and the spoken German fillers do not count on WhatsApp.
    expect(identityConfirmed([agent(identityQuestion("de", "voice")), user("Ja.")])).toBe(false);
    expect(identityConfirmed([agent(de), user("Äh, ja.")])).toBe(false);
  });

  it("on a call, needs the turn to end with our sentence (ARC-133)", () => {
    expect(identityConfirmed([agent(`${q} Or would you rather have the pharmacist call you back?`), user("Yes")], "spoken")).toBe(false);
    expect(identityConfirmed([agent(`I asked "${q}" and you said no. Is that right?`), user("Right")], "spoken")).toBe(false);
    expect(identityConfirmed([agent(`${q} [pauses]`), user("Yes")], "spoken")).toBe(true);
  });
});
