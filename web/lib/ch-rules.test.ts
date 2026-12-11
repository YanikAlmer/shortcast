import { describe, expect, it, vi } from "vitest";
import { handleRulesPost, MAX_QUESTION, readAnswer, serviceOnline, type RulesReply } from "./ch-rules";

// The rules service (rag/serve.py) is faked: no test reaches a model, the database or a running service.

const SOURCE = {
  n: 2, id: "bag-rs-engpass.de:3.1#0", ref: "bag-rs-engpass:3.1", title: "Rundschreiben des BAG vom 29. April 2025 zur Vergütung bei Versorgungsengpässen",
  label: "Ziff. 3.1", heading: "Gesetzliche Grundlagen", publisher: "BAG", doc_date: "2025-04-29", lang: "de",
  url: "https://www.bag.admin.ch/dam/de/sd-web/x/Rundschreiben.pdf",
};
const GOOD = {
  question: "Wer übernimmt die Kosten eines Imports?", lang: "de", refused: false, reason: "",
  answer: "Die OKP übernimmt die Kosten. [Source 2]",
  claims: [{ text: "Die OKP übernimmt die Kosten.", source: 2, quote: "so übernimmt die obligatorische Krankenpflegeversicherung (OKP) die Kosten" }],
  quotes: [{ source: 2, text: "so übernimmt die obligatorische Krankenpflegeversicherung (OKP) die Kosten" }],
  sources: [SOURCE], dropped: [], retrieved: [{ ...SOURCE, n: 1, title: "KVV", url: "https://fedlex.admin.ch/a" }, SOURCE],
  note: "Auszug aus amtlichen Quellen (Stand siehe Quelle). Keine Therapieempfehlung und keine Rechtsberatung.",
  usage: { model: "claude-sonnet-5-5", seconds: 7 }, a_key_added_later: { anything: true },
};
const REFUSED = { ...GOOD, refused: true, reason: "below_threshold", answer: "Das steht nicht in meinen Quellen.", claims: [], quotes: [], sources: [] };

const post = (body: unknown) => new Request("http://app.test/api/ch/rules", {
  method: "POST", headers: { "Content-Type": "application/json", Cookie: "sb-session=secret" }, body: JSON.stringify(body),
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const signedIn = async () => true;
const URL_ = "http://127.0.0.1:8787";

async function call(body: unknown, deps: Partial<Parameters<typeof handleRulesPost>[1]> = {}) {
  const res = await handleRulesPost(post(body), { signedIn, serviceUrl: URL_, ...deps });
  return { status: res.status, body: (await res.json()) as RulesReply };
}

describe("POST /api/ch/rules", () => {
  it("refuses a visitor who is not signed in as a pharmacy, without calling the service", async () => {
    const fetch = vi.fn();
    expect(await call({ question: "Frage" }, { signedIn: async () => false, fetch })).toEqual({ status: 401, body: { state: "error", error: "signed_out" } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("says the service is not running when RAG_SERVICE_URL is unset or empty", async () => {
    const fetch = vi.fn();
    for (const serviceUrl of [undefined, "", "  "]) {
      expect(await call({ question: "Frage" }, { serviceUrl, fetch })).toEqual({ status: 503, body: { state: "offline" } });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("says the service is not running when nothing answers at the address", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("fetch failed: ECONNREFUSED"));
    expect(await call({ question: "Frage" }, { fetch })).toEqual({ status: 503, body: { state: "offline" } });
  });

  it("reports a service error, not a crash, when the service fails or times out", async () => {
    const failed = vi.fn().mockResolvedValue(json({ error: "answer_failed", message: "The answer failed (RuntimeError)." }, 500));
    expect(await call({ question: "Frage" }, { fetch: failed })).toEqual({ status: 502, body: { state: "error", error: "service_error" } });

    const notJson = vi.fn().mockResolvedValue(new Response("<html>proxy error</html>", { status: 200 }));
    expect((await call({ question: "Frage" }, { fetch: notJson })).body).toEqual({ state: "error", error: "service_error" });

    const timeout = vi.fn().mockRejectedValue(Object.assign(new Error("timed out"), { name: "TimeoutError" }));
    expect(await call({ question: "Frage" }, { fetch: timeout })).toEqual({ status: 504, body: { state: "error", error: "service_error" } });

    const busy = vi.fn().mockResolvedValue(json({ error: "busy", message: "..." }, 503));
    expect(await call({ question: "Frage" }, { fetch: busy })).toEqual({ status: 503, body: { state: "error", error: "busy" } });
  });

  it("forwards only the trimmed question, with a timeout, and returns the answer for the page", async () => {
    const fetch = vi.fn().mockResolvedValue(json(GOOD));
    const { status, body } = await call({ question: "  Wer übernimmt die Kosten eines Imports?  ", pharmacy: "x", k: 50 }, { fetch });
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8787/answer");
    expect(JSON.parse(init.body as string)).toEqual({ question: "Wer übernimmt die Kosten eines Imports?" });
    expect(init.headers).toEqual({ "Content-Type": "application/json" }); // no cookie, no user
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(status).toBe(200);
    expect(body).toEqual({
      state: "answer",
      answer: {
        lang: "de", refused: false, reason: "", text: GOOD.answer, note: GOOD.note,
        claims: [{
          text: "Die OKP übernimmt die Kosten.", quote: GOOD.claims[0].quote,
          source: { n: 2, title: SOURCE.title, label: "Ziff. 3.1", heading: "Gesetzliche Grundlagen", publisher: "BAG", docDate: "2025-04-29", lang: "de", url: SOURCE.url },
        }],
      },
    });
  });

  it("keeps a path in RAG_SERVICE_URL", async () => {
    const fetch = vi.fn().mockResolvedValue(json(GOOD));
    await call({ question: "Frage" }, { fetch, serviceUrl: "http://127.0.0.1:8787/rag" });
    expect(fetch.mock.calls[0][0]).toBe("http://127.0.0.1:8787/rag/answer");
  });

  it("passes a refusal through as an answer with no claims", async () => {
    const fetch = vi.fn().mockResolvedValue(json(REFUSED));
    const { status, body } = await call({ question: "Wie wird das Wetter?" }, { fetch });
    expect(status).toBe(200);
    expect(body).toMatchObject({ state: "answer", answer: { refused: true, reason: "below_threshold", text: "Das steht nicht in meinen Quellen.", claims: [] } });
  });

  it("refuses an empty or over-long question before calling the service", async () => {
    const fetch = vi.fn();
    expect(await call({ question: "a".repeat(MAX_QUESTION + 1) }, { fetch })).toEqual({ status: 413, body: { state: "error", error: "question_too_long" } });
    expect((await call({ question: ` ${"a".repeat(MAX_QUESTION)} ` }, { fetch: vi.fn().mockResolvedValue(json(GOOD)) })).status).toBe(200);
    for (const body of [{}, { question: "   " }, { question: 42 }, null]) {
      expect(await call(body, { fetch })).toEqual({ status: 400, body: { state: "error", error: "no_question" } });
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("POST /api/ch/rules: the daily limit (ARC-134)", () => {
  it("answers 429 daily_limit without calling the service when the budget is used up", async () => {
    const fetch = vi.fn();
    const takeBudget = vi.fn().mockResolvedValue(false);
    expect(await call({ question: "Frage" }, { fetch, takeBudget })).toEqual({ status: 429, body: { state: "error", error: "daily_limit" } });
    expect(takeBudget).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("takes one use for a question that goes to the service, before the service is asked", async () => {
    const order: string[] = [];
    const takeBudget = vi.fn(async () => (order.push("budget"), true));
    const fetch = vi.fn(async () => (order.push("service"), json(GOOD)));
    expect((await call({ question: "Frage" }, { fetch, takeBudget })).status).toBe(200);
    expect(order).toEqual(["budget", "service"]);
  });

  it("takes nothing for a request that never reaches the service", async () => {
    const takeBudget = vi.fn().mockResolvedValue(true);
    const fetch = vi.fn();
    await call({ question: "Frage" }, { signedIn: async () => false, fetch, takeBudget });
    await call({ question: "   " }, { fetch, takeBudget });
    await call({}, { fetch, takeBudget });
    await call({ question: "x".repeat(MAX_QUESTION + 1) }, { fetch, takeBudget });
    await call({ question: "Frage" }, { serviceUrl: undefined, fetch, takeBudget });
    expect(takeBudget).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("readAnswer", () => {
  it("drops links that are not http(s) and claims without text, and survives missing keys", () => {
    const a = readAnswer({
      refused: false, lang: "fr",
      claims: [{ text: "A.", source: 1, quote: "q" }, { text: "", source: 1, quote: "q" }, { text: "B.", source: 9 }, "junk"],
      sources: [{ n: 1, title: "T", url: "javascript:alert(1)", doc_date: null }],
    });
    expect(a?.claims).toEqual([
      { text: "A.", quote: "q", source: { n: 1, title: "T", label: "", heading: "", publisher: "", docDate: "", lang: "", url: null } },
      { text: "B.", quote: "", source: null },
    ]);
    expect(a?.note).toBe("");
  });

  it("is null for something that is not an answer", () => {
    expect(readAnswer(null)).toBeNull();
    expect(readAnswer({ error: "answer_failed" })).toBeNull();
    expect(readAnswer([GOOD])).toBeNull();
  });
});

describe("serviceOnline", () => {
  it("is true only when /health says ok", async () => {
    expect(await serviceOnline(undefined, vi.fn())).toBe(false);
    expect(await serviceOnline(URL_, vi.fn().mockResolvedValue(json({ ok: true })))).toBe(true);
    expect(await serviceOnline(URL_, vi.fn().mockResolvedValue(json({ ok: false })))).toBe(false);
    expect(await serviceOnline(URL_, vi.fn().mockRejectedValue(new TypeError("ECONNREFUSED")))).toBe(false);
    const f = vi.fn().mockResolvedValue(json({ ok: true }));
    await serviceOnline(`${URL_}/`, f);
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:8787/health");
  });
});
