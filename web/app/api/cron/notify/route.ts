import { runAutoNotify } from "@/lib/comms/auto-notify";
import { safeEqual } from "@/lib/comms/config";
import { sweepStuck } from "@/lib/comms/heads-up";
import { providers } from "@/lib/comms/providers";
import { runReminders } from "@/lib/comms/reminders";
import { logError } from "@/lib/log-error";
import { adminDb } from "@/lib/supabase/admin";

/**
 * Automatic Heads-up for pharmacies that chose it on the settings page: sends what
 * new shortage changes call for. Run it after the nightly Fimea import. Vercel Cron
 * calls it with `Authorization: Bearer $CRON_SECRET`.
 *
 * It also sends the reminders patients asked for a week ago (reminders.ts), for every
 * pharmacy whatever its mode: that promise was made to the patient. And it ends contacts
 * that were paid for and never placed (sweepStuck), giving their credit back.
 *
 * Reminders and the automatic run send only between 09:00 and 18:00 at the pharmacy
 * (lib/comms/contact-hours.ts), so the schedule in vercel.json must put this run inside
 * those hours; a run outside them sends nothing and leaves everything for the next one.
 *
 * The three parts do not depend on each other: each is tried even if another one fails
 * (ARC-132), and the answer is 500 when any of them did, so the failure shows in the cron's log.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = adminDb();
  const failed: string[] = [];
  async function part<T>(name: string, run: () => Promise<T>): Promise<T | null> {
    try {
      return await run();
    } catch (e) {
      logError(`notify cron: ${name} failed`, e);
      failed.push(name);
      return null;
    }
  }
  const swept = await part("sweep", () => sweepStuck(db));
  const reminders = await part("reminders", () => runReminders(db, providers));
  const runs = await part("automatic", () => runAutoNotify(db, providers));
  if (runs?.some((r) => r.failed)) failed.push("automatic (one pharmacy)");
  return Response.json(
    {
      pharmacies: runs?.length ?? 0,
      sent: runs?.reduce((n, r) => n + r.sent.length, 0) ?? 0,
      skipped: runs?.reduce((n, r) => n + r.skipped.length, 0) ?? 0,
      held: (runs?.filter((r) => r.held).length ?? 0) + (reminders?.filter((r) => r.skipped === "quiet_hours").length ?? 0),
      reminders: reminders?.filter((r) => r.result?.status === "placed").length ?? 0,
      swept: swept ?? 0,
      failed,
    },
    { status: failed.length ? 500 : 200 },
  );
}
