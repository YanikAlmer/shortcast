// Public webhook routes read their body before they can check its signature, so the read itself is capped:
// a declared Content-Length over the cap is refused unread, and a body without one stops at the first byte past it.
// The caps sit far above any real event: a Twilio form post is a few kB, a Keenable monitor event a few kB,
// a CREEM event (checkout, subscription, refund, each with its product and customer) under 10 kB,
// an ElevenLabs post-call transcript some tens of kB.

export const MAX_BODY = {
  twilio: 64 * 1024,
  keenable: 256 * 1024,
  creem: 256 * 1024,
  elevenlabs: 2 * 1024 * 1024,
} as const;

export const tooLarge = () => new Response("payload too large", { status: 413 });

/** The body as UTF-8 text, or null when it is larger than `max` bytes. */
export async function readCapped(request: Request, max: number): Promise<string | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
