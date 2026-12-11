import { agentToolsSecret, safeEqual } from "@/lib/comms/config";
import { startInboundCall } from "@/lib/comms/voice";
import { adminDb } from "@/lib/supabase/admin";
import { MAX_BODY, readCapped, tooLarge } from "@/lib/webhook-body";

/** ElevenLabs asks this before it answers an inbound call: which pharmacy was dialled, and what does the agent say first? */
export async function POST(request: Request) {
  if (!safeEqual(request.headers.get("x-agent-secret") ?? "", agentToolsSecret())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const raw = await readCapped(request, MAX_BODY.elevenlabs);
  if (raw === null) return tooLarge();
  let body: Record<string, string> = {};
  try {
    body = JSON.parse(raw) ?? {};
  } catch {}
  return Response.json(await startInboundCall(adminDb(), body));
}
