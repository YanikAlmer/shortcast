import { describe, expect, it } from "vitest";
import { COUNTRIES, guessCountry, homeOf, isCountry, placesFor, sees, zoneOf } from "./country";

describe("country", () => {
  it("knows exactly FI and CH", () => {
    expect([...COUNTRIES]).toEqual(["FI", "CH"]);
    expect(isCountry("FI")).toBe(true);
    expect(isCountry("CH")).toBe(true);
    for (const bad of ["fi", "ch", "", " FI", "SE", undefined, null, 1, "toString"]) expect(isCountry(bad)).toBe(false);
  });

  it("takes the time zone from the country, else from the language", () => {
    expect(zoneOf("FI", "de")).toBe("Europe/Helsinki");
    expect(zoneOf("CH", "fi")).toBe("Europe/Zurich");
    expect(zoneOf("CH", "en")).toBe("Europe/Zurich");
    expect(zoneOf(null, "de")).toBe("Europe/Zurich");
    expect(zoneOf(null, "fi")).toBe("Europe/Helsinki");
    expect(zoneOf(null, "en")).toBe("Europe/Helsinki");
  });

  it("shows a market's pages to its own country, and both when none is chosen", () => {
    expect(sees("FI", "FI")).toBe(true);
    expect(sees("FI", "CH")).toBe(false);
    expect(sees("CH", "CH")).toBe(true);
    expect(sees("CH", "FI")).toBe(false);
    expect(sees(null, "FI")).toBe(true);
    expect(sees(null, "CH")).toBe(true);
  });

  it("starts a Swiss pharmacy on its stock-up list", () => {
    expect(homeOf("CH")).toBe("/app/stockup");
    expect(homeOf("FI")).toBe("/app");
    expect(homeOf(null)).toBe("/app");
  });

  it("guesses Switzerland for German only", () => {
    expect(guessCountry("de")).toBe("CH");
    expect(guessCountry("fi")).toBe("FI");
    expect(guessCountry("sv")).toBe("FI");
    expect(guessCountry("en")).toBe("FI");
  });

  const items = [
    { href: "/app", market: "FI" as const },
    { href: "/app/shelf", market: "FI" as const, menuOnPhone: true },
    { href: "/app/stockup", market: "CH" as const, menuOnPhone: true },
    { href: "/app/rules", market: "CH" as const },
  ];

  it("keeps the places of the pharmacy's own country", () => {
    expect(placesFor("FI", items)).toEqual(items.slice(0, 2));
    expect(placesFor(null, items)).toEqual(items);
    expect(placesFor("CH", items).map((i) => i.href)).toEqual(["/app/stockup", "/app/rules"]);
  });

  it("puts every Swiss place into the phone tabs for CH and leaves menuOnPhone alone otherwise", () => {
    expect(placesFor("CH", items).map((i) => i.menuOnPhone)).toEqual([false, false]);
    expect(placesFor("FI", items).map((i) => i.menuOnPhone)).toEqual([undefined, true]);
    expect(placesFor(null, items).map((i) => i.menuOnPhone)).toEqual([undefined, true, true, undefined]);
    expect(items[2].menuOnPhone).toBe(true); // the input is not changed
  });
});
