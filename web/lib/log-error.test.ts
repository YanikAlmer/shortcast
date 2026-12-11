import { afterEach, describe, expect, it, vi } from "vitest";
import { errorSummary, logError } from "./log-error";

const NUMBER = "+358401234567";
const TEXT = "Hei, tarvitsen Ketipinor 300 mg, olen Maija Virtanen";

describe("errorSummary", () => {
  it("keeps the status, the code and the class name", () => {
    const twilio = Object.assign(new Error(`The 'To' number ${NUMBER} is not a valid phone number`), { name: "RestException", status: 400, code: 21211, moreInfo: "https://www.twilio.com/docs/errors/21211" });
    expect(errorSummary(twilio)).toBe("status 400, code 21211, RestException");
    expect(errorSummary({ statusCode: 429, name: "TooManyRequestsError", body: { detail: TEXT } })).toBe("status 429, TooManyRequestsError");
    expect(errorSummary({ response: { status: 502, data: TEXT } })).toBe("status 502");
    expect(errorSummary({ code: "23505", message: `Key (phone)=(${NUMBER}) already exists.`, details: NUMBER })).toBe("code 23505");
    expect(errorSummary(new TypeError("fetch failed"))).toBe("TypeError");
  });

  it("never passes on the message, the body or a value that is not a plain word", () => {
    const cases: unknown[] = [
      new Error(`${TEXT} ${NUMBER}`),
      { status: `500 ${NUMBER}`, code: `${TEXT}`, name: `Error for ${NUMBER}`, message: TEXT, body: TEXT },
      { code: "a".repeat(41), name: "x".repeat(60) },
      { status: 12.5, code: { nested: NUMBER }, name: 7 },
      { response: TEXT },
    ];
    for (const error of cases) {
      const out = errorSummary(error);
      expect(out).not.toContain(NUMBER);
      expect(out).not.toContain("Ketipinor");
      expect(out).not.toContain("Maija");
    }
    expect(errorSummary(cases[1])).toBe("no details");
  });

  it("says so when there is nothing to keep", () => {
    for (const error of [null, undefined, "a string that could be a patient's text", 42, {}]) expect(errorSummary(error)).toBe("no details");
  });
});

describe("logError", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes one line: our message and the summary, not the error object", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logError("heads_up 12 could not be placed", Object.assign(new Error(`${TEXT} ${NUMBER}`), { status: 400, code: 21211 }));
    expect(spy.mock.calls).toEqual([["heads_up 12 could not be placed (status 400, code 21211, Error)"]]);
  });
});
