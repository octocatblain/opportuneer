import type { Metadata } from "next";
import { Combobox, Select } from "@/components/select";
import { BarList, DailyBars } from "@/components/usage-charts";
import {
  deleteAiKeyAction,
  setDailyLimitAction,
  setStrongAreasAction,
  refreshModelsAction,
  setModelAction,
  setPrimaryProviderAction,
  useAiKeyAction,
} from "@/app/ai-actions";
import { Panel, SectionTabs } from "@/components/section-tabs";
import { CallList } from "@/components/ai-call-list";
import { UsageFilters } from "@/components/usage-filters";
import { EditAiKeySheet } from "@/components/edit-ai-key-sheet";
import { AddAiKeySheet } from "@/components/add-ai-key-sheet";
import { SubmitButton } from "@/components/submit-button";
import {
  btn,
  btnGhost,
  btnSignal,
  Card,
  Chip,
  Empty,
  Flash,
  input,
  PageHeader,
  PAGE_SIZE,
  pageParam,
  Pagination,
} from "@/components/ui";
import { aiStatus } from "@/lib/ai";
import { aiUsageFor } from "@/lib/ai/usage";
import {
  aiAdminState,
  PROVIDERS,
  PROVIDER_LABEL,
  STRONG_AREAS,
} from "@/lib/ai/keys";
import { addIndustryAction, deleteIndustryAction, updateIndustryAction } from "@/app/industry-actions";
import { refreshIndustryPresets } from "@/lib/kyc";
import { db } from "@/lib/db";
import { requireOwner } from "@/lib/auth";
import { ACTION_LABEL, actionLabel } from "@/lib/credits";

export const metadata: Metadata = { title: "AI usage" };

const TASK_LABEL: Record<string, string> = {
  ...ACTION_LABEL,
  scan: "Company scan",
  about: "Company profile lookup",
};
const taskLabel = (t: string | null) => (t ? (TASK_LABEL[t] ?? t) : "Other");
const kes = (n: number) =>
  `KES ${n.toLocaleString("en-KE", { minimumFractionDigits: n > 0 && n < 10 ? 2 : 0, maximumFractionDigits: 2 })}`;
const delta = (cur: number, prev: number) =>
  prev === 0 ? null : Math.round(((cur - prev) / prev) * 100);
const num = (n: number) => n.toLocaleString("en-KE");

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
}) {
  return (
    <div className="rounded-md bg-white p-4 shadow-[var(--shadow-card)]">
      <div className="text-xs font-medium uppercase tracking-wide text-muted">
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-ink">
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** My Workspace: the real AI usage (calls, tokens, cost) of company scans, research, pitches and decks. */
export default async function AiUsage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    ok?: string;
    error?: string;
    account?: string;
    range?: string;
    provider?: string;
    task?: string;
    status?: string;
  }>;
}) {
  const user = await requireOwner();
  const sp = await searchParams;
  const page = pageParam(sp.page);
  const days = [7, 30, 90].includes(Number(sp.range)) ? Number(sp.range) : 30;
  const provider = sp.provider || undefined;
  const task = sp.task || undefined;
  const status =
    sp.status === "ok" || sp.status === "failed" ? sp.status : undefined;
  const account = sp.account?.trim() || user.id; // a user id, "all" or "none"
  await refreshIndustryPresets(true);
  const industryRows = await db.industryPreset.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  const [u, setup] = await Promise.all([
    aiUsageFor(account, {
      days,
      page,
      pageSize: PAGE_SIZE,
      provider,
      task,
      status,
    }),
    aiAdminState(),
  ]);
  // The model each provider uses now. The database choice decides; a provider with nothing saved uses the built-in default.
  const live = await aiStatus();
  const fallback: Record<string, { model: string; stronger: string | null }> = {
    claude: { model: live.claudeModel, stronger: live.claudePremiumModel },
    openai: { model: live.openaiModel, stronger: null },
    deepseek: {
      model: live.deepseekModel,
      stronger: live.deepseekPremiumModel,
    },
    gemini: { model: live.geminiModel.split(",")[0].trim(), stronger: null },
  };
  const inUse = (p: (typeof setup)[number]) => ({
    model: p.choice.model || fallback[p.provider].model,
    saved: Boolean(p.choice.model),
    stronger:
      fallback[p.provider].stronger === null
        ? null
        : p.choice.premium || p.choice.model || fallback[p.provider].stronger,
    strongerSaved: Boolean(p.choice.premium),
  });
  const base = "/me/usage";
  const filterQuery = (n: number) => {
    const q = new URLSearchParams();
    if (sp.account) q.set("account", sp.account);
    if (sp.range) q.set("range", sp.range);
    if (provider) q.set("provider", provider);
    if (task) q.set("task", task);
    if (status) q.set("status", status);
    if (n > 1) q.set("page", String(n));
    return q.size ? `?${q}` : "";
  };
  const accountOptions = [
    { value: user.id, label: "My account" },
    { value: "all", label: "All accounts" },
    ...u.accounts
      .filter((a) => a.id !== user.id)
      .map((a) => ({ value: a.id, label: `${a.label} (${a.calls})` })),
  ];
  const showAccount = account === "all";
  // One row per stored key.
  const keyRows = setup.flatMap((p) => [
    ...p.keys.map((k) => ({
      id: k.id,
      provider: p.provider,
      primary: p.primary,
      label: k.label,
      hint: `…${k.last4}`,
      source: "app" as const,
      inUse: k.enabled && k.readable,
      unreadable: !k.readable,
      model: p.choice.model || "Default",
      added: k.createdAt,
    })),
  ]);
  return (
    <div className="space-y-6">
      <Flash ok={sp.ok} error={sp.error} />
      <PageHeader
        title="AI usage"
        sub="Every AI call in the period chosen below: company scans, research, pitches and decks, with the real tokens used and what the provider charged."
      />
      <UsageFilters
        active={Boolean(sp.account || sp.range || provider || task || status)}
        filters={[
          {
            name: "account",
            label: "Account",
            value: account,
            options: accountOptions,
          },
          {
            name: "range",
            label: "Period",
            value: String(days),
            options: [7, 30, 90].map((d) => ({
              value: String(d),
              label: `Last ${d} days`,
            })),
          },
          {
            name: "task",
            label: "Activity",
            value: task ?? "",
            options: [
              { value: "", label: "All activities" },
              ...u.taskOptions.map((t) => ({
                value: t,
                label: t === "other" ? "Other" : taskLabel(t),
              })),
            ],
          },
          {
            name: "provider",
            label: "Provider",
            value: provider ?? "",
            options: [
              { value: "", label: "All providers" },
              ...u.providerOptions.map((p) => ({
                value: p,
                label: PROVIDER_LABEL[p as keyof typeof PROVIDER_LABEL] ?? p,
              })),
            ],
          },
          {
            name: "status",
            label: "Result",
            value: status ?? "",
            options: [
              { value: "", label: "Any result" },
              { value: "ok", label: "Succeeded" },
              { value: "failed", label: "Failed" },
            ],
          },
        ]}
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="AI calls"
          value={num(u.total.calls)}
          sub={`last ${days} days`}
        />
        <Stat
          label="Tokens"
          value={num(u.total.tokens)}
          sub="input and output"
        />
        <Stat
          label="Web searches"
          value={num(u.total.searches)}
          sub="billed separately by the provider"
        />
        <Stat
          label="Provider cost"
          value={kes(u.total.costKes)}
          sub="estimated from the price table"
        />
      </div>
      <SectionTabs
        title="AI usage"
        items={[
          { id: "overview", label: "Overview" },
          { id: "calls", label: "Latest calls", badge: u.recentTotal },
          {
            id: "providers",
            label: "Providers and keys",
            badge: setup.reduce((n, p) => n + p.keys.length, 0),
          },
          { id: "industries", label: "Industries", badge: industryRows.length },
        ]}
      >
        <Panel id="overview">
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Stat
                label="Success rate"
                value={
                  u.total.calls
                    ? `${Math.round(((u.total.calls - u.failed) / u.total.calls) * 100)}%`
                    : "–"
                }
                sub={`${u.failed} failed call${u.failed === 1 ? "" : "s"}`}
              />
              <Stat
                label="Average cost per call"
                value={
                  u.total.calls ? kes(u.total.costKes / u.total.calls) : "–"
                }
                sub={
                  u.total.calls
                    ? `${num(Math.round(u.total.tokens / u.total.calls))} tokens on average`
                    : undefined
                }
              />
              <Stat
                label="Average time per call"
                value={u.avgMs ? `${(u.avgMs / 1000).toFixed(1)}s` : "–"}
                sub="successful calls"
              />
              <Stat
                label={`Cost vs previous ${days} days`}
                value={
                  delta(u.total.costKes, u.prev.costKes) === null
                    ? "–"
                    : `${delta(u.total.costKes, u.prev.costKes)! > 0 ? "+" : ""}${delta(u.total.costKes, u.prev.costKes)}%`
                }
                sub={`${kes(u.prev.costKes)} and ${num(u.prev.calls)} calls before`}
              />
            </div>
            <div className="grid items-start gap-6 lg:grid-cols-2">
              <Card title="Cost per day (KES)">
                <DailyBars
                  series={u.daily}
                  label="AI cost per day"
                  format={(n) => kes(Math.round(n * 100) / 100)}
                  empty="No AI calls match."
                />
              </Card>
              <Card title="By activity">
                <BarList
                  rows={u.tasks.map((t) => ({
                    key: t.task ?? "other",
                    label: taskLabel(t.task),
                    value: t.costKes || t.calls / 1000,
                    display: kes(t.costKes),
                    sub: `${t.calls} call${t.calls === 1 ? "" : "s"} · ${num(t.tokens)} tokens`,
                  }))}
                  empty="Nothing yet. Run a company scan or draft a pitch."
                />
              </Card>
            </div>
            {showAccount && (
              <Card title="By account">
                <BarList
                  rows={u.byAccount.map((a) => ({
                    key: a.name,
                    label: a.name,
                    value: a.costKes || a.calls / 1000,
                    display: kes(a.costKes),
                    sub: `${a.calls} call${a.calls === 1 ? "" : "s"} · ${num(a.tokens)} tokens`,
                  }))}
                  empty="No AI calls yet."
                />
              </Card>
            )}
            <div className="grid items-start gap-6 lg:grid-cols-2">
              <Card title="By provider">
                <BarList
                  rows={u.providers.map((p) => ({
                    key: p.name,
                    label:
                      PROVIDER_LABEL[p.name as keyof typeof PROVIDER_LABEL] ??
                      p.name,
                    value: p.costKes || p.calls / 1000,
                    display: kes(p.costKes),
                    sub: `${p.calls} call${p.calls === 1 ? "" : "s"} · ${num(p.tokens)} tokens`,
                  }))}
                  empty="No AI calls yet."
                />
              </Card>
              <Card title="By model">
                <BarList
                  rows={u.models.map((m) => ({
                    key: m.name,
                    label: m.name,
                    value: m.costKes || m.calls / 1000,
                    display: kes(m.costKes),
                    sub: `${m.calls} call${m.calls === 1 ? "" : "s"} · ${num(m.tokens)} tokens`,
                  }))}
                  empty="No AI calls yet."
                />
              </Card>
            </div>
            <div className="grid items-start gap-6 lg:grid-cols-2">
              <Card title="Most expensive call">
                {u.costliest ? (
                  <div className="space-y-1 text-sm">
                    <div className="text-2xl font-semibold tabular-nums">
                      {kes(u.costliest.costKes)}
                    </div>
                    <div className="font-medium">
                      {taskLabel(u.costliest.task)}
                    </div>
                    <div className="text-xs text-muted">
                      {u.costliest.provider} · {u.costliest.model} ·{" "}
                      {u.costliest.createdAt.toLocaleString("en-GB", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </div>
                  </div>
                ) : (
                  <Empty>No AI calls yet.</Empty>
                )}
              </Card>
              <Card title="Busiest day">
                {u.busiest && u.busiest.n > 0 ? (
                  <div className="space-y-1 text-sm">
                    <div className="text-2xl font-semibold tabular-nums">
                      {kes(u.busiest.n)}
                    </div>
                    <div className="text-xs text-muted">
                      {u.busiest.date.toLocaleDateString("en-GB", {
                        weekday: "long",
                        day: "numeric",
                        month: "short",
                      })}
                      : the most spent in one day
                    </div>
                  </div>
                ) : (
                  <Empty>No AI calls match.</Empty>
                )}
              </Card>
            </div>
          </div>
        </Panel>
        <Panel id="calls">
          <Card title={`Latest calls (${u.recentTotal})`}>
            {u.recent.length === 0 ? (
              <Empty>No AI calls yet.</Empty>
            ) : (
              <CallList
                showAccount={showAccount}
                rows={u.recent.map((c) => ({
                  id: c.id,
                  at: c.createdAt.toISOString(),
                  activity: taskLabel(c.task),
                  account: c.user?.email ?? "No account (background scan)",
                  provider: c.provider,
                  model: c.model,
                  kind: c.kind,
                  inputTokens: c.inputTokens,
                  outputTokens: c.outputTokens,
                  searches: c.searches,
                  costKes: Number(c.costKes),
                  costUsd: Number(c.costUsd),
                  ok: c.ok,
                  error: c.error,
                  durationMs: c.durationMs,
                  credit: c.ledger
                    ? {
                        label: actionLabel(c.ledger.action),
                        credits: c.ledger.credits,
                        note: c.ledger.note,
                      }
                    : null,
                }))}
              />
            )}
            <Pagination
              page={page}
              total={u.recentTotal}
              hrefFor={(n) => `${base}${filterQuery(n)}#calls`}
            />
          </Card>
        </Panel>
        <Panel id="providers">
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-semibold">Providers and keys</h2>
                <p className="text-sm text-muted">
                  Applies to the whole app, including members&apos; AI actions.
                  Only the primary provider is used, with no fallback to the
                  others: if it fails, the action fails. A newly added key
                  replaces the one in use for that provider; the old one stays
                  in the list. Keys are stored encrypted.
                </p>
              </div>
              <AddAiKeySheet
                providers={PROVIDERS.map((x) => ({
                  value: x,
                  label: PROVIDER_LABEL[x],
                }))}
              />
            </div>
            {setup.every((p) => p.source === "none") && (
              <Card>
                <Empty>
                  No provider is set up yet. Use Add API key to start.
                </Empty>
              </Card>
            )}
            <div className="grid gap-4 lg:grid-cols-2">
              {setup
                .filter((p) => p.source !== "none")
                .map((p) => (
                  <Card
                    key={p.provider}
                    title={p.label}
                    actions={
                      p.primary ? (
                        <Chip tone="mint">Primary</Chip>
                      ) : p.source === "none" ? (
                        <Chip>No key</Chip>
                      ) : undefined
                    }
                  >
                    <div className="space-y-4 text-sm">
                      <p className="text-muted">
                        {p.source === "database"
                          ? "Using a key added in the app."
                          : "Add a key (button above) to use this provider."}
                      </p>
                      {p.source !== "none" && (
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md bg-paper px-3 py-2 text-xs">
                          <dt className="text-muted">Model in use</dt>
                          <dd className="min-w-0 truncate font-medium text-ink">
                            {inUse(p).model}
                            <span className="ml-2 font-normal text-muted">
                              {inUse(p).saved
                                ? "saved in the database"
                                : "default, nothing saved yet"}
                            </span>
                          </dd>
                          {inUse(p).stronger !== null && (
                            <>
                              <dt className="text-muted">Stronger model</dt>
                              <dd className="min-w-0 truncate font-medium text-ink">
                                {inUse(p).stronger}
                                <span className="ml-2 font-normal text-muted">
                                  {inUse(p).strongerSaved
                                    ? "saved in the database"
                                    : "same as the model"}
                                </span>
                              </dd>
                            </>
                          )}
                        </dl>
                      )}

                      {p.source !== "none" && (
                        <form action={setModelAction} className="space-y-2">
                          <input
                            type="hidden"
                            name="provider"
                            value={p.provider}
                          />
                          <label className="block text-xs font-medium text-ink-3">
                            Model
                            <div className="mt-1">
                              <Combobox
                                name="model"
                                options={p.models}
                                defaultValue={p.choice.model ?? ""}
                                placeholder="Built-in default"
                              />
                            </div>
                          </label>
                          {p.provider !== "openai" &&
                            p.provider !== "gemini" && (
                              <label className="block text-xs font-medium text-ink-3">
                                Stronger model (optional, used only for the
                                areas chosen below)
                                <div className="mt-1">
                                  <Combobox
                                    name="premium"
                                    options={p.models}
                                    defaultValue={p.choice.premium ?? ""}
                                    placeholder="Same as the model above"
                                  />
                                </div>
                              </label>
                            )}
                          <div className="flex flex-wrap gap-2">
                            <SubmitButton className={btn} pending="Saving…">
                              Save model
                            </SubmitButton>
                          </div>
                        </form>
                      )}

                      {p.source !== "none" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <form action={refreshModelsAction}>
                            <input
                              type="hidden"
                              name="provider"
                              value={p.provider}
                            />
                            <SubmitButton
                              className={btnGhost}
                              pending="Fetching…"
                            >
                              Refresh available models
                            </SubmitButton>
                          </form>
                          {!p.primary && (
                            <form action={setPrimaryProviderAction}>
                              <input
                                type="hidden"
                                name="provider"
                                value={p.provider}
                              />
                              <SubmitButton
                                className={btnSignal}
                                pending="Switching…"
                              >
                                Make primary
                              </SubmitButton>
                            </form>
                          )}
                        </div>
                      )}
                      {p.source !== "none" && (
                        <p className="text-xs text-muted">
                          {p.models.length
                            ? `${p.models.length} models available${p.modelsAt ? `, updated ${p.modelsAt.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}. Start typing in the model box to pick one.`
                            : "No model list yet: refresh to fetch what this key can use. You can also type any model id."}
                        </p>
                      )}
                    </div>
                  </Card>
                ))}
            </div>

            <Card title="Where the stronger model is used">
              <form action={setStrongAreasAction} className="space-y-3 text-sm">
                <p className="text-muted">
                  The stronger model is used only for the kinds of writing
                  ticked here. Everything else, including research, scans and
                  follow-ups, uses the normal model.
                </p>
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  {STRONG_AREAS.map((a) => (
                    <label key={a.key} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        name="area"
                        value={a.key}
                        defaultChecked={setup[0].strongAreas.includes(a.key)}
                        className="h-4 w-4 accent-[var(--color-signal-dark)]"
                      />
                      {a.label}
                    </label>
                  ))}
                </div>
                <SubmitButton className={btn} pending="Saving…">
                  Save
                </SubmitButton>
              </form>
            </Card>
            <Card title="Daily limit on paid AI calls">
              <form
                action={setDailyLimitAction}
                className="flex flex-wrap items-end gap-3 text-sm"
              >
                <label className="block text-xs font-medium text-ink-3">
                  Calls per day (all accounts, 0 = no paid calls)
                  <input
                    name="limit"
                    type="number"
                    min={0}
                    step={1}
                    required
                    defaultValue={setup[0].dailyLimit}
                    className={`${input} mt-1 w-40`}
                  />
                </label>
                <SubmitButton className={btn} pending="Saving…">
                  Save limit
                </SubmitButton>
                <span className="text-xs text-muted">
                  {live.paidCallsToday} used today
                </span>
              </form>
            </Card>
            <p className="text-xs text-muted">
              Models that aren&apos;t in the price table (App configuration → ai
              → pricesUsd) are costed at zero in the figures above.
            </p>
            <Card
              title={`API keys (${keyRows.length})`}
              actions={
                <AddAiKeySheet
                  providers={PROVIDERS.map((x) => ({
                    value: x,
                    label: PROVIDER_LABEL[x],
                  }))}
                />
              }
            >
              {keyRows.length === 0 ? (
                <Empty>No keys yet. Add one to start using a provider.</Empty>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left text-sm">
                    <thead className="text-xs font-medium uppercase tracking-wide text-muted">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Provider</th>
                        <th className="py-2 pr-3 font-medium">Label</th>
                        <th className="py-2 pr-3 font-medium">Key</th>
                        <th className="py-2 pr-3 font-medium">Source</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 pr-3 font-medium">Model</th>
                        <th className="py-2 pr-3 font-medium">Added</th>
                        <th className="py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rule">
                      {keyRows.map((r) => (
                        <tr key={r.id} className="align-middle">
                          <td className="py-3 pr-3 font-medium">
                            {PROVIDER_LABEL[r.provider]}
                            {r.primary && r.inUse && (
                              <span className="ml-2">
                                <Chip tone="mint">Primary</Chip>
                              </span>
                            )}
                          </td>
                          <td className="py-3 pr-3">{r.label}</td>
                          <td className="py-3 pr-3 tabular-nums text-ink-3">
                            {r.hint}
                          </td>
                          <td className="py-3 pr-3">Added in the app</td>
                          <td className="py-3 pr-3">
                            {r.unreadable ? (
                              <Chip tone="amber">Unreadable</Chip>
                            ) : r.inUse ? (
                              <Chip tone="mint">In use</Chip>
                            ) : (
                              <Chip>Spare</Chip>
                            )}
                          </td>
                          <td className="py-3 pr-3 text-ink-3">{r.model}</td>
                          <td className="py-3 pr-3 text-muted">
                            {r.added
                              ? r.added.toLocaleDateString("en-GB", {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                })
                              : "–"}
                          </td>
                          <td className="py-3 text-right">
                            <div className="flex justify-end gap-2">
                              <EditAiKeySheet
                                id={r.id}
                                provider={PROVIDER_LABEL[r.provider]}
                                label={r.label}
                                last4={r.hint.replace("…", "")}
                              />
                              {!r.inUse && !r.unreadable && (
                                <form action={useAiKeyAction}>
                                  <input type="hidden" name="id" value={r.id} />
                                  <SubmitButton
                                    className={`${btnGhost} !min-h-8 !px-3 !py-1`}
                                    pending="…"
                                  >
                                    Use
                                  </SubmitButton>
                                </form>
                              )}
                              <form action={deleteAiKeyAction}>
                                <input type="hidden" name="id" value={r.id} />
                                <SubmitButton
                                  className={`${btnGhost} !min-h-8 !px-3 !py-1`}
                                  pending="…"
                                  confirm="Delete this key?"
                                >
                                  Delete
                                </SubmitButton>
                              </form>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </Panel>
        <Panel id="industries">
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-semibold">Industries</h2>
              <p className="text-sm text-muted">
                The list offered under Industries to scan (Companies), in onboarding and in profiles. Keywords are whole words; end one with * to match any word starting with it. Saved in the database.
              </p>
            </div>
            <Card title="Add an industry">
              <form action={addIndustryAction} className="space-y-3 text-sm">
                <input name="label" required maxLength={100} placeholder="Name, e.g. Real estate & property" className={input} />
                <textarea name="keywords" required rows={3} placeholder="Keywords, comma or line separated, e.g. real estate, property*, landlord*, estate agent" className={input} />
                <SubmitButton className={btnSignal} pending="Adding…">
                  Add industry
                </SubmitButton>
              </form>
            </Card>
            <Card title={`Industries (${industryRows.length})`}>
              {industryRows.length === 0 ? (
                <Empty>No industries saved yet: the built-in list is in use. Add one to start your own list.</Empty>
              ) : (
                <ul className="divide-y divide-rule">
                  {industryRows.map((r) => (
                    <li key={r.id} className="py-3">
                      <details>
                        <summary className="cursor-pointer text-sm font-medium text-ink">
                          {r.label} <span className="font-normal text-muted">· {r.keywords.length} keywords</span>
                        </summary>
                        <form action={updateIndustryAction} className="mt-3 space-y-2 text-sm">
                          <input type="hidden" name="id" value={r.id} />
                          <input name="label" required maxLength={100} defaultValue={r.label} className={input} />
                          <textarea name="keywords" required rows={3} defaultValue={r.keywords.join(", ")} className={input} />
                          <SubmitButton className={btn} pending="Saving…">
                            Save
                          </SubmitButton>
                        </form>
                        <form action={deleteIndustryAction} className="mt-2">
                          <input type="hidden" name="id" value={r.id} />
                          <SubmitButton className={btnGhost} pending="Deleting…" confirm="Delete this industry?">
                            Delete
                          </SubmitButton>
                        </form>
                      </details>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </Panel>
      </SectionTabs>
    </div>
  );
}
