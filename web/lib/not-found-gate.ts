import "server-only";
import { notFound } from "next/navigation";
import { sql } from "./sql";

// An unknown pack or pharmacy must answer HTTP 404, not the 404 text with 200 (ARC-138). Once a page has begun to
// stream (its loading.tsx or a Suspense fallback is sent), notFound() can only swap the content: the status is
// already 200. So these checks run where nothing has streamed yet: in the pack's layout, and at the top of the
// call page, outside its Suspense.

export const isVnr = (vnr: string) => /^\d{1,8}$/.test(vnr);
export const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/** Whether the register has this VNR. One indexed lookup. */
export async function packExists(vnr: string): Promise<boolean> {
  if (!isVnr(vnr)) return false;
  const [row] = await sql`select 1 from pack_index where vnr = ${vnr}`;
  return !!row;
}

/** Ends the request with a 404 when `found` is false. */
export function orNotFound<T>(found: T | null | undefined | false): T {
  if (!found) notFound();
  return found;
}
