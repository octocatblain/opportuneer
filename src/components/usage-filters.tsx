"use client";

import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Select } from "@/components/select";

export type FilterDef = {
  name: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
};

/** A row of dropdown filters kept in the URL: changing one reloads the page with it applied, from page 1, on the same tab. */
export function UsageFilters({
  filters,
  active,
}: {
  filters: FilterDef[];
  active: boolean;
}) {
  const path = usePathname();
  const params = useSearchParams();
  const [loading, setLoading] = useState(false);
  const go = (q: URLSearchParams) => {
    setLoading(true);
    window.location.assign(
      `${path}${q.size ? `?${q}` : ""}${window.location.hash}`,
    );
  };
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-md bg-white p-3 shadow-[var(--shadow-card)]">
      {filters.map((f) => (
        <label
          key={f.name}
          className="block w-full text-xs font-medium text-muted sm:w-52"
        >
          {f.label}
          <div className="mt-1 text-sm text-ink">
            <Select
              aria-label={f.label}
              defaultValue={f.value}
              onChange={(v) => {
                const q = new URLSearchParams(params);
                q.set(f.name, v);
                q.delete("page");
                q.delete("ok");
                q.delete("error");
                go(q);
              }}
            >
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </div>
        </label>
      ))}
      {active && (
        <button
          type="button"
          disabled={loading}
          onClick={() => go(new URLSearchParams())}
          className="min-h-10 rounded-md px-3 text-sm font-semibold text-signal-dark hover:underline"
        >
          {loading ? "Loading…" : "Clear filters"}
        </button>
      )}
    </div>
  );
}
