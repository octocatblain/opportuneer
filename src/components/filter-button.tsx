"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

/** Submit button for a plain GET form (filters, search). Shows a loading label until the page comes back with the new results. */
export function FilterButton({ children, pending = "Loading…", className }: { children: React.ReactNode; pending?: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const qs = useSearchParams().toString();
  useEffect(() => setBusy(false), [qs]);
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => setBusy(false), 15000);
    return () => clearTimeout(t);
  }, [busy]);
  return (
    <button type="submit" className={className} aria-busy={busy || undefined} disabled={busy} onClick={() => setTimeout(() => setBusy(true), 0)}>
      {busy ? pending : children}
    </button>
  );
}
