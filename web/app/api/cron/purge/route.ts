import { purgeChPatients } from "@/lib/comms/ch-patient";
import { safeEqual } from "@/lib/comms/config";
import { adminDb } from "@/lib/supabase/admin";

/**
 * Daily clean-up (`comms_purge`, migrations 0013 and 0024): closes stale conversations,
 * clears their working memory and call-back numbers, and deletes opt-ins whose
 * shortage is over (pack off Fimea's list for 7 days, or "back in stock" sent).
 * The Swiss opt-ins and conversations (ch_ tables, ARC-110) are cleaned the same way by
 * purgeChPatients, which does nothing until their migration is applied.
 * Vercel Cron calls it with `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const { error } = await adminDb().rpc("comms_purge");
  if (error) throw new Error(`comms_purge failed: ${error.message}`);
  await purgeChPatients(adminDb());
  return Response.json({ ok: true });
}
