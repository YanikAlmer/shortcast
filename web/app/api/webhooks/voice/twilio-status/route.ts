import { config } from "@/lib/comms/config";
import { providers, validTwilioSignature } from "@/lib/comms/providers";
import { handleTwilioCallStatus } from "@/lib/comms/voice";
import { adminDb } from "@/lib/supabase/admin";
import { MAX_BODY, readCapped, tooLarge } from "@/lib/webhook-body";

/** Twilio posts the final status of a Heads-up call it dialled (only when ElevenLabs holds no number of ours). */
export async function POST(request: Request) {
  const signature = request.headers.get("x-twilio-signature");
  if (!signature) return new Response("invalid signature", { status: 403 });
  const raw = await readCapped(request, MAX_BODY.twilio);
  if (raw === null) return tooLarge();
  const params = Object.fromEntries(new URLSearchParams(raw));
  const url = `${config.baseUrl}/api/webhooks/voice/twilio-status`;
  if (!validTwilioSignature(signature, url, params)) {
    return new Response("invalid signature", { status: 403 });
  }
  if (params.CallSid && params.CallStatus) {
    await handleTwilioCallStatus(adminDb(), providers, { callSid: params.CallSid, status: params.CallStatus });
  }
  return new Response(null, { status: 204 });
}
