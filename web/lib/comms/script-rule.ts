// Which Heads-up script may go out for a pack (ARC-132). Two of the four scripts promise the
// patient a pack, so each needs something that backs the promise:
//   back_in_stock  "... is back in stock, and yours is waiting."    the pack is off the official
//                  shortage list, or the pharmacy's shelf count for it is above 0
//   set_aside      "... so we've set your next pack aside."          the shelf count is above 0
// sendHeadsUp checks this itself before any row or debit, so no caller can skip it: the pack
// page, the approvals queue, /api/heads-up, the automatic run and the reminders all pass here.
//
// No shelf count (the pack is not on the pharmacy's shelf list, or its count was never entered)
// is not a count above 0: a promise needs a number someone typed in. The pharmacist enters the
// count on the pack's page and sends again.

import type { Db } from "@/lib/supabase/admin";
import { newestListCut } from "./list-check";
import type { Script } from "./scripts";

export const SCRIPT_STOPS = ["short_no_stock", "short_no_count", "list_cut", "no_stock", "no_count"] as const;
export type ScriptStop = (typeof SCRIPT_STOPS)[number];

export function isScriptStop(value: unknown): value is ScriptStop {
  return typeof value === "string" && (SCRIPT_STOPS as readonly string[]).includes(value);
}

export type ScriptState = {
  /** The pack is in the newest shortage list as active. */
  shortageActive: boolean;
  /** The pharmacy's shelf count; null when there is none. */
  onHand: number | null;
  /** The newest list looks cut (list-check.ts), so "not on the list" proves nothing today. */
  listCut?: boolean;
};

/** Why `script` may not be sent for a pack in this state, or null when it may. */
export function scriptStop(script: Script, state: ScriptState): ScriptStop | null {
  const onShelf = (state.onHand ?? 0) > 0;
  if (script === "back_in_stock") {
    if (onShelf) return null;
    if (state.shortageActive) return state.onHand === null ? "short_no_count" : "short_no_stock";
    return state.listCut ? "list_cut" : null;
  }
  if (script === "set_aside") return onShelf ? null : state.onHand === null ? "no_count" : "no_stock";
  return null;
}

/** The reason in English, for the API's answer and the event log. The pack page has it in four languages (ui-text.ts). */
export const SCRIPT_STOP_TEXT: Record<ScriptStop, string> = {
  short_no_stock: "the medicine is still on the official shortage list and the shelf count is 0, so \"back in stock\" would not be true",
  short_no_count: "the medicine is still on the official shortage list and no shelf count is on file, so \"back in stock\" cannot be checked",
  list_cut: "today's official shortage list looks incomplete, so \"back in stock\" needs a shelf count above 0",
  no_stock: "\"set aside\" promises the patient a pack, and the shelf count is 0",
  no_count: "\"set aside\" promises the patient a pack, and no shelf count is on file",
};

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** What scriptStop needs to know about one pack at one pharmacy, read now. */
export async function scriptState(db: Db, pharmacyId: string, vnr: string): Promise<ScriptState> {
  const [shortage, shelf] = await Promise.all([
    db.from("shortage_current").select("active").eq("vnr", vnr).maybeSingle(),
    db.from("watchlist_item").select("on_hand").eq("pharmacy_id", pharmacyId).eq("vnr", vnr).maybeSingle(),
  ]);
  fail("shortage lookup", shortage.error);
  fail("shelf lookup", shelf.error);
  const state: ScriptState = { shortageActive: Boolean(shortage.data?.active), onHand: (shelf.data?.on_hand as number | null | undefined) ?? null };
  // Only "off the list" with nothing on the shelf rests on the list alone, so only then is the list itself checked.
  if (!state.shortageActive && !((state.onHand ?? 0) > 0)) state.listCut = await newestListCut(db);
  return state;
}
