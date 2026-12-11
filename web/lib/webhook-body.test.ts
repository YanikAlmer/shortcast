import { describe, expect, it } from "vitest";
import { MAX_BODY, readCapped, tooLarge } from "./webhook-body";

const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request("http://app.test/api/webhooks/x", { method: "POST", body, headers, duplex: "half" } as RequestInit);

/** A body that arrives in pieces and counts how many were asked for. */
function pieces(sizes: number[]) {
  const state = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= sizes.length) return controller.close();
      controller.enqueue(new Uint8Array(sizes[state.pulled++]).fill(97));
    },
    cancel() {
      state.cancelled = true;
    },
  }, { highWaterMark: 0 });
  return { stream, state };
}

describe("readCapped", () => {
  it("returns the body as text when it fits, to the byte", async () => {
    expect(await readCapped(post("From=whatsapp%3A%2B358401234567&Body=Hei"), 64)).toBe("From=whatsapp%3A%2B358401234567&Body=Hei");
    expect(await readCapped(post("a".repeat(64)), 64)).toBe("a".repeat(64));
    expect(await readCapped(post("ä".repeat(32)), 64)).toBe("ä".repeat(32)); // 64 bytes, 32 characters
    expect(await readCapped(post(null), 64)).toBe("");
  });

  it("refuses a body one byte over the cap", async () => {
    expect(await readCapped(post("a".repeat(65)), 64)).toBeNull();
    expect(await readCapped(post("ä".repeat(33)), 64)).toBeNull(); // 66 bytes in 33 characters: bytes are counted
  });

  it("refuses on the declared length alone, without reading anything", async () => {
    const { stream, state } = pieces([10, 10]);
    expect(await readCapped(post(stream, { "content-length": "65" }), 64)).toBeNull();
    expect(state.pulled).toBe(0);
  });

  it("does not trust a declared length that is small or unreadable: the bytes are still counted", async () => {
    for (const declared of ["10", "-1", "1e1", "abc", ""]) {
      const { stream } = pieces([40, 40]);
      expect(await readCapped(post(stream, { "content-length": declared }), 64), declared).toBeNull();
    }
  });

  it("stops reading at the first piece past the cap and cancels the rest", async () => {
    const { stream, state } = pieces([40, 40, 40, 40, 40]);
    expect(await readCapped(post(stream), 64)).toBeNull();
    expect(state.pulled).toBeLessThanOrEqual(3);
    expect(state.cancelled).toBe(true);
  });

  it("puts pieces together in order", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of ["{\"type\":", "\"post_call", "_transcription\"}"]) controller.enqueue(new TextEncoder().encode(part));
        controller.close();
      },
    });
    expect(await readCapped(post(stream), 64)).toBe('{"type":"post_call_transcription"}');
  });

  it("has a cap for every provider that posts to us, each far above a real event", () => {
    expect(MAX_BODY).toEqual({ twilio: 64 * 1024, keenable: 256 * 1024, creem: 256 * 1024, elevenlabs: 2 * 1024 * 1024 });
    expect(tooLarge().status).toBe(413);
  });
});
