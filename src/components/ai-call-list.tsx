"use client";

import { useState } from "react";
import { SideSheet } from "@/components/side-sheet";
import { Chip } from "@/components/ui";

export type CallRow = {
  id: string;
  at: string;
  activity: string;
  account: string;
  provider: string;
  model: string;
  kind: string;
  inputTokens: number;
  outputTokens: number;
  searches: number;
  costKes: number;
  costUsd: number;
  ok: boolean | null;
  error: string | null;
  durationMs: number | null;
  credit: { label: string; credits: number; note: string | null } | null;
};

const kes = (n: number) =>
  `KES ${n.toLocaleString("en-KE", { minimumFractionDigits: n > 0 && n < 10 ? 2 : 0, maximumFractionDigits: 2 })}`;
const num = (n: number) => n.toLocaleString("en-KE");
const when = (iso: string, long = false) =>
  new Date(iso).toLocaleString(
    "en-GB",
    long
      ? {
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }
      : { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" },
  );
const secs = (ms: number | null) =>
  ms == null ? "–" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
const status = (c: CallRow) =>
  c.ok === false
    ? "Failed"
    : c.ok === null
      ? "Running or interrupted"
      : "Succeeded";

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="shrink-0 text-muted">{k}</dt>
      <dd className="min-w-0 break-words text-right font-medium tabular-nums text-ink">
        {children}
      </dd>
    </div>
  );
}

/** The latest calls as a list; picking one opens its full log in a right-hand sheet. */
export function CallList({
  rows,
  showAccount,
}: {
  rows: CallRow[];
  showAccount: boolean;
}) {
  const [open, setOpen] = useState<CallRow | null>(null);
  return (
    <>
      <ul className="divide-y divide-rule text-sm">
        {rows.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => setOpen(c)}
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md px-1 py-2 text-left transition-colors hover:bg-paper-2"
            >
              <span className="w-32 shrink-0 text-xs text-muted">
                {when(c.at)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="font-medium">{c.activity}</span>
                {showAccount && (
                  <span className="ml-2 text-xs text-muted">{c.account}</span>
                )}
                <span className="block truncate text-xs text-muted">
                  {c.provider} · {c.model} · {num(c.inputTokens)} in /{" "}
                  {num(c.outputTokens)} out
                  {c.searches ? ` · ${c.searches} searches` : ""} ·{" "}
                  {secs(c.durationMs)}
                  {c.error ? ` · ${c.error.slice(0, 80)}` : ""}
                </span>
              </span>
              {c.ok === false && <Chip tone="amber">failed</Chip>}
              <span className="w-20 text-right tabular-nums">
                {kes(c.costKes)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <SideSheet
        open={open !== null}
        onClose={() => setOpen(null)}
        title="Call details"
        widthClass="max-w-lg"
      >
        {open && (
          <div className="space-y-5 text-sm">
            <div>
              <div className="text-base font-semibold">{open.activity}</div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <Chip
                  tone={
                    open.ok === false ? "amber" : open.ok ? "mint" : "light"
                  }
                >
                  {status(open)}
                </Chip>
                <span className="text-xs text-muted">
                  {when(open.at, true)}
                </span>
              </div>
            </div>
            {open.error && (
              <div
                role="alert"
                className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-800"
              >
                <div className="mb-1 font-semibold">Error</div>
                <p className="whitespace-pre-wrap break-words">{open.error}</p>
              </div>
            )}
            <dl className="divide-y divide-rule border-y border-rule">
              <Row k="Account">{open.account}</Row>
              <Row k="Provider">{open.provider}</Row>
              <Row k="Model">{open.model}</Row>
              <Row k="Type">
                {open.kind === "research" ? "Web research" : "Text generation"}
              </Row>
              <Row k="Duration">{secs(open.durationMs)}</Row>
            </dl>
            <dl className="divide-y divide-rule border-y border-rule">
              <Row k="Input tokens">{num(open.inputTokens)}</Row>
              <Row k="Output tokens">{num(open.outputTokens)}</Row>
              <Row k="Total tokens">
                {num(open.inputTokens + open.outputTokens)}
              </Row>
              <Row k="Web searches">{open.searches}</Row>
              <Row k="Cost (USD)">
                {open.costUsd.toLocaleString("en-US", {
                  minimumFractionDigits: 4,
                  maximumFractionDigits: 6,
                })}
              </Row>
              <Row k="Cost (KES)">{kes(open.costKes)}</Row>
              {open.outputTokens > 0 && (
                <Row k="Cost per 1,000 tokens">
                  {kes(
                    (open.costKes / (open.inputTokens + open.outputTokens)) *
                      1000,
                  )}
                </Row>
              )}
            </dl>
            <dl className="divide-y divide-rule border-y border-rule">
              <Row k="Credits charged">
                {open.credit
                  ? `${Math.abs(open.credit.credits)} (${open.credit.label})`
                  : "None: not charged in credits"}
              </Row>
              {open.credit?.note && <Row k="For">{open.credit.note}</Row>}
              <Row k="Call ID">
                <code className="text-xs">{open.id}</code>
              </Row>
            </dl>
            <p className="text-xs text-muted">
              The prompt and the answer aren&apos;t stored, only what each call
              used and cost.
            </p>
          </div>
        )}
      </SideSheet>
    </>
  );
}
