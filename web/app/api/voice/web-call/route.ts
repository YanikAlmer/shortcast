import { callerAddress, releaseWebCall, webCallLimitText } from "@/lib/comms/limits";
import { COMMS_TEXT } from "@/lib/comms/ui-text";
import { startWebCall } from "@/lib/comms/web-call";
import { cookies } from "next/headers";
import { LANG_COOKIE, pickLang } from "@/lib/i18n";
import { logError } from "@/lib/log-error";
import { adminDb } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Starts a browser call to a pharmacy's front desk: body `{ pharmacy_id, phone? }`.
 * Open to anyone with the patient link, so calls are limited per caller and per pharmacy
 * (ARC-96): over the limit it answers 429 with `Retry-After` and a text for the call page.
 * When the call cannot start (no ElevenLabs token, a database error) it answers 502 with a
 * text for the call page, and the call counts toward no limit (ARC-133).
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { pharmacy_id?: unknown; phone?: unknown } | null;
  const pharmacyId = typeof body?.pharmacy_id === "string" ? body.pharmacy_id : "";
  if (!UUID.test(pharmacyId)) return Response.json({ error: "`pharmacy_id` must be the pharmacy's id." }, { status: 400 });
  const phone = typeof body?.phone === "string" ? body.phone : undefined;
  const lang = pickLang((await cookies()).get(LANG_COOKIE)?.value, request.headers.get("accept-language"));

  let session: Awaited<ReturnType<typeof startWebCall>>;
  try {
    session = await startWebCall(adminDb(), pharmacyId, { address: callerAddress(request.headers), phone });
  } catch (error) {
    logError("browser call could not start", error);
    return Response.json({ error: COMMS_TEXT[lang].call.failed }, { status: 502 });
  }
  if (!session) return Response.json({ error: "No such pharmacy." }, { status: 404 });
  if ("retryAfter" in session) {
    const error = webCallLimitText(lang, session.retryAfter);
    return Response.json({ error, retry_after: session.retryAfter }, { status: 429, headers: { "Retry-After": String(session.retryAfter) } });
  }
  return Response.json(session);
}

/**
 * The call page reports that a call it started never connected: body `{ call_ref }`. Only the
 * same caller's own unconnected call of the last two minutes is released (limits.ts releaseWebCall).
 * Answers 204 either way, so it tells nobody whether an id exists.
 */
export async function DELETE(request: Request) {
  const body = (await request.json().catch(() => null)) as { call_ref?: unknown } | null;
  const callRef = typeof body?.call_ref === "string" ? body.call_ref : "";
  if (!UUID.test(callRef)) return new Response(null, { status: 204 });
  try {
    await releaseWebCall(adminDb(), callRef, callerAddress(request.headers));
  } catch (error) {
    logError("browser call could not be released", error);
  }
  return new Response(null, { status: 204 });
}
