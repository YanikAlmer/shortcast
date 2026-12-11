import { providers, verifiedVoiceEvent } from "@/lib/comms/providers";
import { handleVoiceEvent } from "@/lib/comms/voice";
import { adminDb } from "@/lib/supabase/admin";
import { MAX_BODY, readCapped, tooLarge } from "@/lib/webhook-body";

/** ElevenLabs posts here when a call has ended (with its transcript) or could not be started. */
export async function POST(request: Request) {
  const signature = request.headers.get("elevenlabs-signature");
  if (!signature) return new Response("invalid signature", { status: 401 });
  const raw = await readCapped(request, MAX_BODY.elevenlabs);
  if (raw === null) return tooLarge();
  let event: Record<string, unknown>;
  try {
    event = await verifiedVoiceEvent(raw, signature);
  } catch {
    return new Response("invalid signature", { status: 401 });
  }
  await handleVoiceEvent(adminDb(), providers, event);
  return Response.json({ ok: true });
}
