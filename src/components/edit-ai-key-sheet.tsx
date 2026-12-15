"use client";

import { useState } from "react";
import { updateAiKeyAction } from "@/app/ai-actions";
import { SideSheet } from "@/components/side-sheet";
import { SubmitButton } from "@/components/submit-button";
import { btnGhost, btnSignal, input } from "@/components/ui";

/** Edit a stored key in a right-hand sheet: rename it, and/or replace the secret (e.g. after rotating it with the provider). */
export function EditAiKeySheet({
  id,
  provider,
  label,
  last4,
}: {
  id: string;
  provider: string;
  label: string;
  last4: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${btnGhost} !min-h-8 !px-3 !py-1`}
      >
        Edit
      </button>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={`Edit ${provider} key`}
      >
        <form action={updateAiKeyAction} className="space-y-4 text-sm">
          <input type="hidden" name="id" value={id} />
          <label className="block font-medium">
            Label
            <input
              name="label"
              defaultValue={label}
              maxLength={60}
              required
              className={`${input} mt-1`}
            />
          </label>
          <label className="block font-medium">
            Replace the key (optional)
            <input
              name="key"
              type="password"
              autoComplete="off"
              placeholder={`Leave empty to keep the current key (…${last4})`}
              className={`${input} mt-1`}
            />
            <span className="mt-1 block text-xs font-normal text-muted">
              A new key is tested with the provider before it is saved. The
              current key can&apos;t be shown again.
            </span>
          </label>
          <SubmitButton className={btnSignal} pending="Saving…">
            Save changes
          </SubmitButton>
        </form>
      </SideSheet>
    </>
  );
}
