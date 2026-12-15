import Link from "@/components/nav-link";
import { FlashToast } from "@/components/flash-toast";
import { SourceLabel } from "@/components/brand-icons";
import type { ScoreLine } from "@/lib/scoring";

export const STAGES = ["FOUND", "SHORTLISTED", "DRAFTED", "SENT", "REPLIED", "INTERVIEW", "WON", "LOST", "ARCHIVED"] as const;

export const STAGE_LABEL: Record<string, string> = {
  FOUND: "Found",
  SHORTLISTED: "Shortlisted",
  DRAFTED: "Drafted",
  SENT: "Sent",
  REPLIED: "Replied",
  INTERVIEW: "Interview / Meeting",
  WON: "Won",
  LOST: "Lost",
  ARCHIVED: "Archived",
};

/** Shows the ?ok= / ?error= message as a top-right toast. */
export function Flash({ ok, error }: { ok?: string; error?: string }) {
  return <FlashToast ok={ok} error={error} />;
}

/** Page heading: a plain roman title, an optional meta line (a count or a date) and sub copy. */
export function PageHeader({
  eyebrow,
  title,
  sub,
  actions,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  sub?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {eyebrow && <p className="mt-1 text-sm text-muted">{eyebrow}</p>}
        {sub && <div className="mt-2 max-w-2xl text-sm text-muted">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const CHIP_TONES = {
  light: "bg-paper text-ink-3",
  dark: "bg-ink-3 text-white",
  signal: "bg-signal-soft text-signal-dark",
  cream: "bg-warn-soft text-warn-ink",
  sky: "bg-info-soft text-info-ink",
  mint: "bg-success-soft text-success",
  amber: "bg-warn-soft text-warn-ink",
} as const;

export function Chip({ children, tone = "light" }: { children: React.ReactNode; tone?: keyof typeof CHIP_TONES }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${CHIP_TONES[tone]}`}>{children}</span>
  );
}

export function TrackBadge({ track, both }: { track: "JOB" | "PITCH" | null; both?: boolean }) {
  if (!track) return <Chip>Hold</Chip>;
  return (
    <span className="inline-flex gap-1">
      <Chip tone={track === "JOB" ? "sky" : "signal"}>{track === "JOB" ? "Apply" : "Pitch RSS"}</Chip>
      {both && <Chip tone="signal">+ Pitch RSS</Chip>}
    </span>
  );
}

export function ScorePill({ score }: { score: number | null | undefined }) {
  const s = score ?? 0;
  const tone = score == null ? "bg-paper text-muted" : s >= 70 ? "bg-signal-dark text-white" : s >= 50 ? "bg-ink text-white" : "bg-paper-2 text-ink-3";
  return (
    <span
      title={score == null ? "Not scored" : `Fit score ${score}/100`}
      className={`inline-grid h-8 min-w-9 shrink-0 place-items-center rounded-md px-2 text-sm font-semibold tabular-nums ${tone}`}
    >
      {score ?? "n/a"}
    </span>
  );
}

/** Score criteria as compact rows: label, points, a bar coloured by how much of the maximum was earned, and the reason. */
export function Breakdown({ lines }: { lines: ScoreLine[] }) {
  return (
    <ul className="divide-y divide-rule text-sm">
      {lines.map((l) => {
        const pct = l.max ? Math.max(0, Math.min(100, Math.round((l.points / l.max) * 100))) : 0;
        const bar = pct >= 75 ? "bg-success" : pct >= 40 ? "bg-signal" : "bg-error";
        return (
          <li key={l.label} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium text-ink">{l.label}</span>
              <span className="tabular-nums text-xs text-muted">
                <b className="text-sm font-semibold text-ink">{l.points}</b>/{l.max}
              </span>
            </div>
            <div role="meter" aria-label={l.label} aria-valuemin={0} aria-valuemax={l.max} aria-valuenow={l.points} className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper-2">
              <div className={`h-full rounded-full ${bar}`} style={{ width: `${Math.max(pct, l.points > 0 ? 4 : 0)}%` }} />
            </div>
            {l.note && <div className="mt-1.5 text-xs leading-snug text-muted">{l.note}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/** Big score readout with a verdict, shown above the breakdown. */
export function ScoreHeadline({ score }: { score: number | null | undefined }) {
  const s = score ?? 0;
  const [verdict, tone] = score == null ? ["Not scored", "text-muted"] : s >= 70 ? ["Strong fit", "text-success"] : s >= 50 ? ["Possible fit", "text-ink-3"] : ["Weak fit", "text-error"];
  return (
    <div className="mb-4 flex items-end justify-between gap-3 rounded-md bg-paper px-4 py-3">
      <div>
        <div className="text-xs font-medium uppercase tracking-wide text-muted">Overall</div>
        <div className={`text-sm font-semibold ${tone}`}>{verdict}</div>
      </div>
      <div className="tabular-nums text-ink">
        <span className="text-4xl font-semibold leading-none">{score ?? "n/a"}</span>
        {score != null && <span className="text-sm text-muted"> /100</span>}
      </div>
    </div>
  );
}

/**
 * Section card: a flat white panel with a hairline border. `tone="dark"` is a recessed panel
 * (the second neutral). `index` is still accepted by callers but is no longer drawn.
 */
export function Card({
  title,
  children,
  actions,
  tone = "light",
  id,
}: {
  id?: string;
  title?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  index?: number;
  tone?: "light" | "dark";
}) {
  return (
    <section id={id} className={`scroll-mt-24 rounded-md p-5 shadow-[var(--shadow-card)] ${tone === "dark" ? "bg-paper-2" : "bg-white"}`}>
      {(title || actions) && (
        <div className="mb-4 flex items-start justify-between gap-3">
          {title && <h2 className="text-lg font-semibold leading-tight text-ink">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md border border-dashed border-rule px-4 py-6 text-center text-sm text-muted">{children}</p>;
}

export function OppRow({
  o,
  base,
  href,
  showTrack = true,
}: {
  /** URL prefix of the workspace the row is shown in: /me or /app. */
  base: string;
  /** Link target, when the row should not open the workspace's own opportunity page (e.g. the admin's read-only view). */
  href?: string;
  /** Show the Apply / Pitch badge (only meaningful in My Workspace, which has both tracks). */
  showTrack?: boolean;
  o: {
    id: string;
    title: string;
    track: "JOB" | "PITCH";
    fitScore: number | null;
    location: string | null;
    remote: boolean;
    source: string;
    verified?: boolean;
    company: { name: string } | null;
    fitBreakdown?: unknown;
  };
}) {
  const fb = o.fitBreakdown as { belowTarget?: boolean } | null;
  const location = o.remote ? `Remote${o.location ? ` (${o.location})` : ""}` : (o.location ?? "");
  return (
    <Link
      href={href ?? `${base}/opportunities/${o.id}`}
      className="group -mx-3 grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-md px-3 py-2 transition-colors hover:bg-paper active:bg-paper-2 md:grid-cols-[2.5rem_minmax(0,1fr)_11rem_9rem_auto]"
    >
      <ScorePill score={o.fitScore} />
      <div className="min-w-0">
        <div className="truncate font-medium group-hover:underline">{o.title}</div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span className="truncate">{o.company?.name ?? "No company"}</span>
          {location && <span className="truncate md:hidden">{location}</span>}
          {o.verified && <Chip tone="mint">verified employer</Chip>}
          {fb?.belowTarget && <Chip tone="cream">below pay target</Chip>}
        </div>
      </div>
      <span className="hidden truncate text-sm text-muted md:block">{location}</span>
      <span className="hidden text-sm text-muted md:block">
        <SourceLabel source={o.source} />
      </span>
      {showTrack && <TrackBadge track={o.track} />}
    </Link>
  );
}

/** Segmented filter (view / track filters). */
export function Segmented({ items }: { items: { href: string; label: string; active: boolean }[] }) {
  return (
    <div className="inline-flex flex-wrap gap-0.5 rounded-md bg-white p-1 text-sm shadow-[var(--shadow-card)]">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={i.active ? "page" : undefined}
          className={`rounded-md px-3 py-1.5 font-medium transition-colors ${i.active ? "bg-ink text-white" : "text-muted hover:bg-paper-2 hover:text-ink active:bg-paper-3"}`}
        >
          {i.label}
        </Link>
      ))}
    </div>
  );
}

export const input =
  "w-full rounded-md border border-rule bg-white px-3 py-2 text-sm text-ink placeholder:text-mist transition-colors hover:border-ink-3 disabled:bg-paper disabled:text-mist";
export const btn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-ink px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-ink-3 active:translate-y-px active:bg-ink-2 disabled:opacity-60";
export const btnSignal =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-signal-dark px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-signal-deep active:translate-y-px active:bg-signal-deep disabled:opacity-60";
export const btnGhost =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-rule bg-white px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-paper-2 active:translate-y-px active:bg-paper-3 disabled:opacity-60";

export const PAGE_SIZE = 25;

/** Read ?page= safely (1-based). */
export const pageParam = (v: string | undefined) => Math.max(1, Math.floor(Number(v)) || 1);

/** Prev / numbered / next pager. `hrefFor` builds the link for a page number. Renders nothing for a single page. */
export function Pagination({ page, total, pageSize = PAGE_SIZE, hrefFor }: { page: number; total: number; pageSize?: number; hrefFor: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const cur = Math.min(page, pages);
  const nums = [...new Set([1, 2, cur - 1, cur, cur + 1, pages - 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const item = "rounded-md px-3 py-1.5 text-sm font-medium transition-colors";
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 pt-2">
      <span className="text-xs text-muted">
        Showing {(cur - 1) * pageSize + 1} to {Math.min(cur * pageSize, total)} of {total}
      </span>
      <div className="inline-flex flex-wrap items-center gap-0.5 rounded-md border border-rule bg-white p-0.5">
        {cur > 1 ? (
          <Link href={hrefFor(cur - 1)} rel="prev" className={`${item} text-muted hover:bg-paper-2 hover:text-ink active:bg-paper-3`}>
            Previous
          </Link>
        ) : (
          <span className={`${item} text-mist`}>Previous</span>
        )}
        {nums.map((n, i) => (
          <span key={n} className="inline-flex items-center">
            {i > 0 && n - nums[i - 1] > 1 && <span className="px-1 text-mist">…</span>}
            <Link
              href={hrefFor(n)}
              aria-current={n === cur ? "page" : undefined}
              className={`${item} tabular-nums ${n === cur ? "bg-ink text-white" : "text-muted hover:bg-paper-2 hover:text-ink active:bg-paper-3"}`}
            >
              {n}
            </Link>
          </span>
        ))}
        {cur < pages ? (
          <Link href={hrefFor(cur + 1)} rel="next" className={`${item} text-muted hover:bg-paper-2 hover:text-ink active:bg-paper-3`}>
            Next
          </Link>
        ) : (
          <span className={`${item} text-mist`}>Next</span>
        )}
      </div>
    </nav>
  );
}

/** Shown to the superuser when viewing another user's record: everything is read-only. */
export function ReadOnlyNotice({ owner }: { owner: string }) {
  return (
    <div role="status" className="rounded-md border border-warn-ink/25 bg-warn-soft px-4 py-3 text-sm text-warn-ink">
      Admin view: this belongs to <b>{owner}</b>. You can read it but not change it.
    </div>
  );
}

/** " · 5 credits" after an AI button's label; nothing when the action is free for this account. */
export function CostTag({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span className="font-normal opacity-80">
      {" "}
      · {n} credit{n === 1 ? "" : "s"}
    </span>
  );
}
