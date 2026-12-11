import { config } from "@/lib/comms/config";
import { providers, validTwilioSignature } from "@/lib/comms/providers";
import { handleWhatsAppMessage } from "@/lib/comms/whatsapp";
import { adminDb } from "@/lib/supabase/admin";
import { MAX_BODY, readCapped, tooLarge } from "@/lib/webhook-body";

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response/>';

/** Twilio posts every incoming WhatsApp message here. The reply goes out through the API, so the response body stays empty. */
export async function POST(request: Request) {
  const signature = request.headers.get("x-twilio-signature");
  if (!signature) return new Response("invalid signature", { status: 403 });
  const raw = await readCapped(request, MAX_BODY.twilio);
  if (raw === null) return tooLarge();
  const params = Object.fromEntries(new URLSearchParams(raw));
  const url = `${config.baseUrl}/api/webhooks/whatsapp`;
  if (!validTwilioSignature(signature, url, params)) {
    return new Response("invalid signature", { status: 403 });
  }
  if (params.MessageSid && params.From && params.To) {
    await handleWhatsAppMessage(adminDb(), providers, {
      sid: params.MessageSid,
      from: params.From,
      to: params.To,
      body: params.Body ?? "",
    });
  }
  return new Response(EMPTY_TWIML, { headers: { "content-type": "text/xml" } });
}
