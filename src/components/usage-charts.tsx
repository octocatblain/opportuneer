/**
 * Small single-series charts for the usage pages, in the same style as the analytics page: one hue (signal), thin bars
 * anchored to the baseline, a hover tooltip per bar, and the numbers also shown as text so nothing is colour-only.
 */
import { Empty } from "@/components/ui";

const short = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });

/** One bar per day. `format` writes a value for the tooltip and the peak label. */
export function DailyBars({ series, label, format = (n) => String(n), empty = "Nothing in this period." }: { series: { date: Date; n: number }[]; label: string; format?: (n: number) => string; empty?: string }) {
  const total = series.reduce((s, d) => s + d.n, 0);
  if (!series.length || total === 0) return <Empty>{empty}</Empty>;
  const max = Math.max(1, ...series.map((s) => s.n));
  return (
    <>
      <div className="flex h-32 items-end gap-[2px]" role="img" aria-label={`${label}: ${format(total)} in total over ${series.length} days, peak ${format(max)}`}>
        {series.map((s) => (
          <div key={s.date.toISOString()} className="relative flex h-full flex-1 items-end" title={`${short(s.date)}: ${format(s.n)}`}>
            <div className={`w-full rounded-t ${s.n ? "bg-signal" : "bg-paper"}`} style={{ height: s.n ? `${Math.max(4, (s.n / max) * 100)}%` : "2px" }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted">
        <span>{short(series[0].date)}</span>
        <span>
          total {format(total)} · peak {format(max)}
        </span>
        <span>{short(series[series.length - 1].date)}</span>
      </div>
    </>
  );
}

/** Horizontal bars for a ranked list, with the value written beside each label. */
export function BarList({ rows, empty = "Nothing yet." }: { rows: { key: string; label: React.ReactNode; value: number; display: string; sub?: string }[]; empty?: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  const max = Math.max(1e-9, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2 text-sm">
      {rows.map((r) => (
        <li key={r.key} title={`${r.display}${r.sub ? ` · ${r.sub}` : ""}`}>
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate">{r.label}</span>
            <span className="shrink-0 tabular-nums text-ink-3">
              {r.display}
              {r.sub && <span className="ml-2 text-xs text-muted">{r.sub}</span>}
            </span>
          </div>
          <div className="mt-1 h-1 rounded-full bg-paper">
            <div className="h-full rounded-full bg-signal" style={{ width: `${Math.max(1, (r.value / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
