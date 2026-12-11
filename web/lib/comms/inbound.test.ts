import { describe, expect, it } from "vitest";
import { bareKey, isStop, letteredKey, textOnly, timeZoneOf, whichHeadsUp } from "./inbound";
import { TABLE_H } from "./inbound.fixtures";

describe("isStop (ARC-131)", () => {
  it.each(TABLE_H)("opts out on %j (table H)", (text) => {
    expect(isStop(text)).toBe(true);
  });

  it.each([
    "älä lähetä", "Älä lähetä enää viestejä", "nicht mehr schreiben", "Bitte nicht mehr schreiben", "keine nachrichten",
    "unsubscribe", "Please unsubscribe me", "stop sending me messages", "Can you stop", "sluta skicka", "Inga fler meddelanden",
    "Cancel please", "end messages", "STOP 🙏🙏", "’STOP’", "stop, cancel", "Stopp!!!", "  stop  ",
  ])("opts out on %j", (text) => {
    expect(isStop(text)).toBe(true);
  });

  it.each([
    "when will the shortage stop being a problem for my mother's tablets?",
    "Should I stop taking it?",
    "Stop taking it?",
    "Can I cancel my pickup?",
    "cancel it",
    "When does it end?",
    "Is it the end of the shortage",
    "Don't stop",
    "Soll ich aufhören?",
    "stop the tablets",
    "Kann ich die Abholung beenden",
    "1",
    "",
    "Hello",
    "no more pain please",
  ])("does not opt out on %j", (text) => {
    expect(isStop(text)).toBe(false);
  });

  // The coordinator's probe at review (9 Dec): "no more" and "ei enää" also answer the agent's own question,
  // "don't call" with a channel named asks for that channel, and "will it stop?" is about the shortage.
  it.each([
    "No more calls please", "Don't call me", "Do not call again", "Don't text or call me", "Ei enää viestejä, kiitos",
    "Inga fler samtal", "Stop this", "Can you stop it", "Send no more messages",
  ])("opts out on %j", (text) => {
    expect(isStop(text)).toBe(true);
  });

  it.each([
    "No more, thanks", "No more", "Ei enää", "Ei enää, kiitos", "Inga fler, tack", "Inga mer tack",
    "Don't call, text me", "Dont call just text", "Can it stop?", "Will it stop?", "Will that stop?", "That will stop",
  ])("does not opt out on %j", (text) => {
    expect(isStop(text)).toBe(false);
  });
});

describe("keys", () => {
  it("reads a bare key, and nothing longer", () => {
    expect(bareKey(" 1 ")).toBe("1");
    expect(bareKey("2.")).toBe("2");
    expect(bareKey("12")).toBeNull();
    expect(bareKey("1 please")).toBeNull();
  });

  it("reads a letter and a key in either order", () => {
    expect(letteredKey("A1")).toEqual({ letter: 0, key: "1" });
    expect(letteredKey("b 2")).toEqual({ letter: 1, key: "2" });
    expect(letteredKey("2B")).toEqual({ letter: 1, key: "2" });
    expect(letteredKey("B12")).toBeNull();
    expect(letteredKey("A")).toBeNull();
  });
});

describe("fixed sentences", () => {
  it("tells two Heads-ups apart by when they were sent, and names nothing else", () => {
    const sent = [new Date("2026-12-07T08:15:00Z"), new Date("2026-12-08T07:30:00Z")];
    expect(whichHeadsUp(sent, "en", timeZoneOf("Finland"))).toBe(
      "We have sent you 2 messages that are waiting for your answer: A, sent Monday 7 December at 10:15; and B, sent Tuesday 8 December at 09:30. Which one are you answering? Please reply with the letter and the number, for example A1.",
    );
    const de = whichHeadsUp(sent, "de", timeZoneOf("Switzerland"));
    expect(de).toContain("A, gesendet am Montag, 7. Dezember, um 09:15 Uhr");
    expect(de).not.toContain("ß");
  });

  it("answers a message without text in the patient's language", () => {
    expect(textOnly("en")).toMatch(/^I can only read text messages\./);
    expect(textOnly("de")).toMatch(/^Ich kann nur Textnachrichten lesen\./);
  });
});
