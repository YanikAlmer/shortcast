import { agentToolsSecret, patientLangFor, safeEqual } from "@/lib/comms/config";
import { providers } from "@/lib/comms/providers";
import { isToolName, runTool } from "@/lib/comms/tools";
import { findVoiceConversation } from "@/lib/comms/voice";
import { adminDb } from "@/lib/supabase/admin";

/**
 * The voice agent's tools. ElevenLabs calls this during a phone call with the
 * shared secret in `x-agent-secret` and its own conversation id in the body; the
 * conversation row decides which pharmacy and which Heads-up the call is about.
 * `call_ref` (our own conversation id) finds the row the first time, for calls Twilio
 * dialled and for browser calls.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/agent-tools/[tool]">) {
  if (!safeEqual(request.headers.get("x-agent-secret") ?? "", agentToolsSecret())) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const { tool } = await ctx.params;
  if (!isToolName(tool)) return Response.json({ error: "unknown tool" }, { status: 404 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const ref = typeof body?.conversation_id === "string" ? body.conversation_id : "";
  const db = adminDb();
  const conv = await findVoiceConversation(db, ref, body?.call_ref, { openOnly: true });
  if (!conv) return Response.json({ error: "No open call with that id. Offer a call back from the pharmacist." }, { status: 404 });

  // The identity check reads the call's transcript from ElevenLabs under the id ElevenLabs
  // itself filled in (system__conversation_id), not anything the voice model passed (ARC-72).
  const out = await runTool(db, conv, tool, body ?? {}, patientLangFor("voice"), { callTranscript: () => providers.callTranscript(ref) });
  return Response.json(out.result);
}
