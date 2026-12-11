import Link from "next/link";
import type { InsightsPage } from "@/components/insights/context";
import { Spark } from "@/components/insights/parts";
import type { TopRow } from "@/lib/insights";

// The model's own checks and the Finland-wide shortage-risk list, shown under the timeline on the forecast page.

export function QualityTable({ ctx }: { ctx: InsightsPage }) {
  const { t, data, nf, fill } = ctx;
  const o = data.onset, s = data.slip;
  const rows: [string, string, string][] = [];
  // No "days before Fimea" row: a random list gives the same number (Finland model audit, ARC-82). The top-N count is one
  // test date, so it is shown next to what a random list would hold.
  if (o?.auc != null) rows.push([t.quality.auc, nf(o.auc, 3), o.aucBaseline != null ? nf(o.aucBaseline, 3) : "–"]);
  if (o?.caught != null) rows.push([fill(t.quality.caught, { n: o.topN ?? 100 }), o.randomCaught != null ? `${nf(o.caught)} (${fill(t.quality.random, { r: nf(o.randomCaught, 1) })})` : nf(o.caught), o.baselineCaught != null ? nf(o.baselineCaught) : "–"]);
  if (s?.auc != null) rows.push([`${t.mine.ifSlips}: AUC`, nf(s.auc, 3), "–"]);
  if (s?.brier != null) rows.push([t.quality.brier, nf(s.brier, 3), s.brierTrust != null ? nf(s.brierTrust, 3) : "–"]);
  if (s?.maeDays != null) rows.push([t.quality.mae, fill(t.quality.days, { n: nf(s.maeDays) }), s.maeTrust != null ? fill(t.quality.days, { n: nf(s.maeTrust) }) : "–"]);
  if (s?.slipped != null) rows.push([t.quality.slipped, `${nf(s.slipped)} / ${nf(s.labelled)}`, "–"]);
  return (
    <table className="w-full text-[13px]">
      <thead>
        <tr className="text-left text-[11.5px] text-ink-3">
          <th className="py-1.5 font-medium" />
          <th className="py-1.5 text-right font-medium">{t.mine.ours}</th>
          <th className="py-1.5 pl-3 text-right font-medium">{t.quality.rule.replace(": {n}", "")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, a, b]) => (
          <tr key={k} className="border-t border-line">
            <th scope="row" className="py-2 pr-2 text-left font-normal text-ink-2">{k}</th>
            <td className="tnum py-2 text-right font-semibold">{a}</td>
            <td className="tnum py-2 pl-3 text-right text-ink-3">{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TopTable({ rows, ctx, keep = rows.length }: { rows: TopRow[]; ctx: InsightsPage; keep?: number }) {
  const { t, pc } = ctx;
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:-mx-5 sm:px-5">
      <table className="w-full min-w-[520px] text-[13px]">
        <thead>
          <tr className="text-left text-[11.5px] text-ink-3">
            <th className="py-2 font-medium">{ctx.d.grid.colMedicine}</th>
            <th className="py-2 font-medium">{t.tl.risk}</th>
            <th className="py-2 font-medium">{t.mine.signals}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.vnr} className="border-t border-line" data-fold={i >= keep ? "" : undefined}>
              <td className="py-2 pr-3">
                <Link href={`/app/pack/${r.vnr}`} className="font-semibold hover:text-ice">{r.name} {r.strength}</Link>
                {r.substance && <span className="block truncate text-[12px] text-ink-3">{r.substance.toLowerCase()}</span>}
              </td>
              <td className="py-2 pr-3">
                <span className="flex items-center gap-2">
                  <span className="tnum w-10 text-right font-semibold">{pc(r.p)}</span>
                  <span className="h-1.5 w-24 rounded-full bg-raise-2"><span className="block h-full rounded-full bg-risk-high" style={{ width: `${Math.min(100, (r.p / 0.25) * 100)}%` }} /></span>
                </span>
              </td>
              <td className="py-1"><Spark values={r.spark} label={t.mine.signals} className="h-6 w-20" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
