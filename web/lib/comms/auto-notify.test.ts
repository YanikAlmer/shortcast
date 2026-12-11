import { describe, expect, it } from "vitest";
import { automaticMode, autoScript, isNotifyMode } from "./auto-notify";
import { CONTACT_HOURS, inContactHours, localHour, timeZoneOf } from "./contact-hours";
import { LIST_CUT_SHARE, listCut } from "./list-check";
import { isScriptStop, SCRIPT_STOP_TEXT, SCRIPT_STOPS, scriptStop } from "./script-rule";
import { SCRIPTS } from "./scripts";
import { COMMS_TEXT } from "./ui-text";

describe("automatic Heads-up", () => {
  it("says a shortage has ended only with a pack on the shelf (ARC-132)", () => {
    expect(autoScript("resolved", { onHand: 1, patients: 3 })).toBe("back_in_stock");
    expect(autoScript("resolved", { onHand: 12, patients: 1 })).toBe("back_in_stock");
    // "Resolved" only means the pack left Fimea's file.
    expect(autoScript("resolved", { onHand: 0, patients: 1 })).toBeNull();
    expect(autoScript("resolved", { onHand: null, patients: 1 })).toBeNull();
  });
  it("sets a pack aside for a new or reopened shortage only when the shelf covers every opted-in patient (ARC-132)", () => {
    expect(autoScript("new", { onHand: 3, patients: 3 })).toBe("set_aside");
    expect(autoScript("reopened", { onHand: 5, patients: 1 })).toBe("set_aside");
    // One pack on the shelf and three patients: two of them would be promised a pack that is not there.
    expect(autoScript("new", { onHand: 1, patients: 3 })).toBeNull();
    expect(autoScript("reopened", { onHand: 2, patients: 3 })).toBeNull();
    expect(autoScript("new", { onHand: 0, patients: 1 })).toBeNull();
    expect(autoScript("new", { onHand: null, patients: 1 })).toBeNull();
    expect(autoScript("new", { onHand: 4, patients: 0 })).toBeNull();
  });
  it("ignores date moves, which need the pharmacist's judgement", () => {
    expect(autoScript("end_moved_later", { onHand: 5, patients: 1 })).toBeNull();
    expect(autoScript("start_changed", { onHand: 5, patients: 1 })).toBeNull();
  });
  it("has one automatic mode, whichever value is stored", () => {
    expect([isNotifyMode("auto_call"), isNotifyMode("auto_text"), isNotifyMode("sms"), isNotifyMode(undefined)]).toEqual([true, true, false, false]);
    expect([automaticMode("manual"), automaticMode("auto_call"), automaticMode("auto_text")]).toEqual(["auto_call", "auto_call", "auto_text"]);
    for (const t of Object.values(COMMS_TEXT)) expect(t.settings.modes.auto_call).toEqual(t.settings.modes.auto_text);
  });
});

describe("which script may go out (ARC-132)", () => {
  const off = { shortageActive: false }, short = { shortageActive: true };

  it("back in stock: off the shortage list, or a pack on the shelf", () => {
    expect(scriptStop("back_in_stock", { ...off, onHand: null })).toBeNull();
    expect(scriptStop("back_in_stock", { ...off, onHand: 0 })).toBeNull();
    expect(scriptStop("back_in_stock", { ...short, onHand: 2 })).toBeNull();
    expect(scriptStop("back_in_stock", { ...short, onHand: 0 })).toBe("short_no_stock");
    expect(scriptStop("back_in_stock", { ...short, onHand: null })).toBe("short_no_count");
  });
  it("back in stock: a cut list does not count as off the list, a pack on the shelf still does", () => {
    expect(scriptStop("back_in_stock", { ...off, onHand: null, listCut: true })).toBe("list_cut");
    expect(scriptStop("back_in_stock", { ...off, onHand: 0, listCut: true })).toBe("list_cut");
    expect(scriptStop("back_in_stock", { ...off, onHand: 1, listCut: true })).toBeNull();
  });
  it("set aside: only with a pack on the shelf, whatever the list says", () => {
    for (const list of [off, short]) {
      expect(scriptStop("set_aside", { ...list, onHand: 1 })).toBeNull();
      expect(scriptStop("set_aside", { ...list, onHand: 0 })).toBe("no_stock");
      expect(scriptStop("set_aside", { ...list, onHand: null })).toBe("no_count");
    }
  });
  it("leaves the two scripts that promise no pack alone", () => {
    for (const script of ["solution_ready", "see_doctor"] as const) {
      expect(scriptStop(script, { ...short, onHand: null, listCut: true })).toBeNull();
    }
  });
  it("has a reason for every stop, in English and in the four languages of the page", () => {
    expect(SCRIPTS).toHaveLength(4);
    for (const stop of SCRIPT_STOPS) {
      expect(isScriptStop(stop)).toBe(true);
      expect(SCRIPT_STOP_TEXT[stop].length).toBeGreaterThan(20);
      for (const t of Object.values(COMMS_TEXT)) expect(t.panel.stops[stop].length).toBeGreaterThan(20);
    }
    expect(isScriptStop("anything")).toBe(false);
    expect(isScriptStop(["no_stock"])).toBe(false);
  });
});

describe("a believable shortage list (ARC-132)", () => {
  it("accepts an ordinary day", () => {
    // 8 Dec 2026 on the team database: 34 resolved and 32 new or reopened of 709.
    expect(listCut({ before: 709, resolved: 34, appeared: 32 })).toBe(false);
    expect(listCut({ before: 709, resolved: 0, appeared: 0 })).toBe(false);
    expect(listCut({ before: 100, resolved: 20, appeared: 20 })).toBe(false);
  });
  it("rejects a day that lost more than the set share of the day before", () => {
    expect(LIST_CUT_SHARE).toBe(0.2);
    expect(listCut({ before: 100, resolved: 21, appeared: 0 })).toBe(true);
    // An empty file: every pack reads as resolved.
    expect(listCut({ before: 709, resolved: 709, appeared: 0 })).toBe(true);
  });
  it("rejects the day after a cut list, when every pack comes back as new", () => {
    expect(listCut({ before: 12, resolved: 0, appeared: 697 })).toBe(true);
    expect(listCut({ before: 100, resolved: 0, appeared: 21 })).toBe(true);
  });
  it("rejects changes with no earlier list to compare with", () => {
    expect(listCut({ before: null, resolved: 3, appeared: 0 })).toBe(true);
    expect(listCut({ before: 0, resolved: 0, appeared: 2 })).toBe(true);
    expect(listCut({ before: null, resolved: 0, appeared: 0 })).toBe(false);
  });
});

describe("contact hours (ARC-132)", () => {
  const at = (iso: string) => new Date(iso);

  it("is 09:00 to 18:00 in Helsinki, winter and summer", () => {
    expect(CONTACT_HOURS).toEqual({ from: 9, to: 18 });
    // Winter: Helsinki is UTC+2.
    expect(inContactHours(at("2026-12-09T06:59:59Z"), "Europe/Helsinki")).toBe(false);
    expect(inContactHours(at("2026-12-09T07:00:00Z"), "Europe/Helsinki")).toBe(true);
    expect(inContactHours(at("2026-12-09T15:59:59Z"), "Europe/Helsinki")).toBe(true);
    expect(inContactHours(at("2026-12-09T16:00:00Z"), "Europe/Helsinki")).toBe(false);
    // Summer: UTC+3.
    expect(inContactHours(at("2026-07-01T05:59:59Z"), "Europe/Helsinki")).toBe(false);
    expect(inContactHours(at("2026-07-01T06:00:00Z"), "Europe/Helsinki")).toBe(true);
    expect(inContactHours(at("2026-07-01T15:00:00Z"), "Europe/Helsinki")).toBe(false);
    expect(localHour(at("2026-12-09T22:30:00Z"), "Europe/Helsinki")).toBe(0);
  });
  it("holds the old cron time back and lets the new one through, in Helsinki and in Zurich", () => {
    for (const zone of ["Europe/Helsinki", "Europe/Zurich"]) {
      for (const day of ["2026-12-09", "2026-07-01"]) {
        expect(inContactHours(at(`${day}T05:30:00Z`), zone)).toBe(false);
        // Vercel may start a daily cron at any minute of its hour.
        expect(inContactHours(at(`${day}T08:00:00Z`), zone)).toBe(true);
        expect(inContactHours(at(`${day}T08:59:59Z`), zone)).toBe(true);
      }
    }
  });
  it("takes the time zone from the pharmacy's own line, else Helsinki", () => {
    expect(timeZoneOf({ voice_line: "+358912345678" })).toBe("Europe/Helsinki");
    expect(timeZoneOf({ voice_line: "+41441234567" })).toBe("Europe/Zurich");
    expect(timeZoneOf({ voice_line: null })).toBe("Europe/Helsinki");
    expect(timeZoneOf({ voice_line: "+4930123456" })).toBe("Europe/Helsinki");
  });
});
