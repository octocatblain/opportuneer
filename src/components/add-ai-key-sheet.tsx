"use client";

import { useState } from "react";
import { addAiKeyAction } from "@/app/ai-actions";
import { Select } from "@/components/select";
import { SideSheet } from "@/components/side-sheet";
import { SubmitButton } from "@/components/submit-button";
import { btnSignal, input } from "@/components/ui";

/** "Add an API key" in a right-hand sheet. The key is tested with the provider first, then stored encrypted. */
export function AddAiKeySheet({ providers }: { providers: { value: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={btnSignal}>
        Add API key
      </button>
      <SideSheet open={open} onClose={() => setOpen(false)} title="Add an API key">
        <form action={addAiKeyAction} className="space-y-4 text-sm">
          <p className="text-muted">The key is tested with the provider, stored encrypted, and never shown again. It replaces the key in use for that provider; the old one stays in the list so you can switch back.</p>
          <label className="block font-medium">
            Provider
            <div className="mt-1">
              <Select name="provider" required defaultValue="" aria-label="Provider">
                <option value="" disabled>
                  Choose a provider
                </option>
                {providers.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </div>
          </label>
          <label className="block font-medium">
            Label (optional)
            <input name="label" maxLength={60} placeholder="e.g. Personal account" className={`${input} mt-1`} />
          </label>
          <label className="block font-medium">
            API key
            <input name="key" type="password" required autoComplete="off" autoFocus placeholder="Paste the key" className={`${input} mt-1`} />
          </label>
          <SubmitButton className={btnSignal} pending="Checking the key…">
            Check and add key
          </SubmitButton>
        </form>
      </SideSheet>
    </>
  );
}
