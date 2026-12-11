import { sendHeadsUp } from "@/lib/comms/heads-up";
import { providers } from "@/lib/comms/providers";
import { SCRIPT_STOP_TEXT } from "@/lib/comms/script-rule";
import { isScript } from "@/lib/comms/scripts";
import { adminDb } from "@/lib/supabase/admin";
import { currentUser } from "@/lib/session";
import { PHARMACY_COLUMNS, type Pharmacy } from "@/lib/supabase/pharmacy";

/**
 * "Notify regular patients": body `{ vnr, script? }`. `script` is the one the
 * ladder result calls for (see `pickScript`); it may be left out only when the
 * shortage is over, which always means "back in stock". A script that promises
 * a pack ("back in stock", "set aside") is answered with 409 and the reason when
 * the shelf or the shortage list does not back it.
 */
export async function POST(request: Request) {
  const pharmacy = await signedInPharmacy();
  if (!pharmacy) return Response.json({ error: "Sign in as the pharmacy first." }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { vnr?: unknown; script?: unknown } | null;
  const vnr = typeof body?.vnr === "string" ? body.vnr.trim() : "";
  if (!/^\d{4,8}$/.test(vnr)) return Response.json({ error: "`vnr` must be the pack's VNR number." }, { status: 400 });

  const db = adminDb();
  let script = body?.script;
  if (script === undefined) {
    const { data, error } = await db.from("shortage_current").select("active").eq("vnr", vnr).maybeSingle();
    if (error) throw new Error(`shortage lookup failed: ${error.message}`);
    if (data?.active) {
      return Response.json({ error: "This medicine is still short: say which `script` the ladder result calls for." }, { status: 400 });
    }
    script = "back_in_stock";
  }
  if (!isScript(script)) return Response.json({ error: "Unknown `script`." }, { status: 400 });

  const sent = await sendHeadsUp(db, providers, pharmacy, { vnr, script });
  // The script promises a pack that neither the shelf nor the shortage list backs (script-rule.ts): nothing was sent.
  if (sent.refused) {
    return Response.json({ error: `Not sent: ${SCRIPT_STOP_TEXT[sent.refused]}.`, refused: sent.refused, product: sent.product }, { status: 409 });
  }
  return Response.json(sent);
}

/** The signed-in pharmacist's pharmacy, with the comms columns (lines, hours) the Heads-up needs. */
async function signedInPharmacy(): Promise<Pharmacy | null> {
  const user = await currentUser();
  if (!user) return null;
  const { data, error } = await adminDb().from("pharmacy").select(PHARMACY_COLUMNS).eq("owner", user.id).maybeSingle();
  if (error) throw new Error(`pharmacy lookup failed: ${error.message}`);
  return data as Pharmacy | null;
}
