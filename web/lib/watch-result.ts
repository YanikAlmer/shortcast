import { fill, type Dict } from "@/lib/i18n";

// What a paste into the watch list did, said in one line: "4 added. 1 not found." The paste box shows it, and so
// does the Today page after the first paste, because that paste replaces the first-run page and its form (ARC-137).

export type WatchResult = { added: number; unknown: number; over: number; limit: number };
type Words = Pick<Dict["gate"], "watchAdded" | "watchUnknown" | "watchOver">;

export function watchResultText(gate: Words, r: WatchResult): string {
  return [
    fill(gate.watchAdded, { n: r.added }),
    r.unknown ? fill(gate.watchUnknown, { n: r.unknown }) : "",
    r.over ? fill(gate.watchOver, { n: r.over, m: r.limit }) : "",
  ].filter(Boolean).join(" ");
}

/** The address the first paste lands on. The limit is the plan's and is read again on the page. */
export function watchResultHref(r: Omit<WatchResult, "limit">): string {
  return `/app?${new URLSearchParams({ added: String(r.added), unknown: String(r.unknown), over: String(r.over) })}`;
}

/** Reads the result back from the Today page's query; null when there is none or it is not counts. */
export function readWatchResult(sp: Record<string, string | string[] | undefined>, limit: number): WatchResult | null {
  const count = (k: string) => {
    const v = sp[k];
    return typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : null;
  };
  const added = count("added"), unknown = count("unknown"), over = count("over");
  if (added === null || unknown === null || over === null) return null;
  return { added, unknown, over, limit };
}
