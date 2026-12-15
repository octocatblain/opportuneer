"use client";

import { useState } from "react";
import { addCompanyAction } from "@/app/pitch-actions";
import { SideSheet } from "@/components/side-sheet";
import { SubmitButton } from "@/components/submit-button";
import { btnSignal, input } from "@/components/ui";

/** "Add prospect" button + right-hand sidebar form. */
export function AddProspectSheet() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={btnSignal}>
        Add a prospect
      </button>
      <SideSheet open={open} onClose={() => setOpen(false)} title="Add a prospect" widthClass="max-w-xl">
        <form action={addCompanyAction} className="space-y-4 text-sm">
          <input name="name" required autoFocus placeholder="Company name" className={input} />
          <input name="website" placeholder="Website (e.g. example.co.ke)" className={input} />
          <textarea name="notes" rows={7} placeholder="What you know: where you found them, branches, staff size, pain points, contacts…" className={input} />
          <SubmitButton className={btnSignal}>Add company</SubmitButton>
          <p className="text-xs leading-relaxed text-muted">
            After adding, open the company from the list and press “Research this company” to have the AI read their website and write a brief.
          </p>
          <p className="text-xs leading-relaxed text-muted">
            Places to find prospects: trade associations and member directories in your target industries, chambers of commerce, Google Maps searches by industry and town, LinkedIn company searches, and companies whose job posts show a need your services could fill.
          </p>
        </form>
      </SideSheet>
    </>
  );
}
