"use client";

import { useState } from "react";
import { createDeckAction } from "@/app/pitch-actions";
import { Select } from "@/components/select";
import { SideSheet } from "@/components/side-sheet";
import { SubmitButton } from "@/components/submit-button";
import { btnGhost, btnSignal, CostTag, input } from "@/components/ui";
import { DECK_OUTLINES, outlineTitles } from "@/lib/pitch/deck-render";

type CompanyOption = { id: string; name: string; researched: boolean };

/** "New deck" button + right-hand sidebar form (prospect, title, audience, AI brief). */
export function NewDeckSheet({ companies, defaultCompanyId, cost, back, defaultOpen = false }: { companies: CompanyOption[]; defaultCompanyId?: string; cost: number; back: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={btnSignal}>
        New deck
      </button>
      <SideSheet open={open} onClose={() => setOpen(false)} title="New deck" widthClass="max-w-xl">
        <form action={createDeckAction} className="space-y-4 text-sm">
          <input type="hidden" name="back" value={back} />
          <label className="block font-medium">
            Prospect
            <Select name="companyId" defaultValue={defaultCompanyId ?? ""} className={`${input} mt-1`}>
              <option value="">None: a general capabilities deck</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.researched ? "" : " (not researched)"}
                </option>
              ))}
            </Select>
          </label>
          <fieldset>
            <legend className="font-medium">Outline</legend>
            <p className="mt-0.5 text-xs text-muted">The slide structure to start from. "Draft with AI" rewrites the slides; "Start from the outline" keeps them as is.</p>
            <ul className="mt-2 space-y-2">
              {DECK_OUTLINES.map((o, i) => (
                <li key={o.id}>
                  <label className="flex cursor-pointer gap-3 rounded-md border border-line p-3 has-[:checked]:border-ink has-[:checked]:bg-paper">
                    <input type="radio" name="outline" value={o.id} defaultChecked={i === 0} className="mt-1" />
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {o.name} <span className="font-normal text-muted">· {outlineTitles(o).length} slides</span>
                      </span>
                      <span className="block text-xs text-muted">{o.description}</span>
                      <span className="mt-1 block text-xs text-ink-3">{outlineTitles(o).join(" → ")}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <input name="title" placeholder="Title (optional: named after the prospect)" maxLength={120} className={input} />
          <textarea name="audience" rows={2} maxLength={400} placeholder="Who will see it and what it should achieve, e.g. 'MD and finance lead; agree a paid pilot'" className={input} />
          <textarea name="brief" rows={6} maxLength={2000} placeholder="Notes for the AI: the angle, points that must be in, things to avoid…" className={input} />
          <div className="flex flex-wrap gap-2">
            <SubmitButton name="mode" value="ai" className={btnSignal} pending="Drafting… (1–2 min)" blocking={{ title: "Drafting your pitch deck…", detail: "Building the slides from the research, your pitch and your packages. This usually takes 1 to 2 minutes." }}>
              Draft with AI
              <CostTag n={cost} />
            </SubmitButton>
            <SubmitButton name="mode" value="blank" className={btnGhost} pending="Creating…">
              Start from the outline
            </SubmitButton>
          </div>
          <p className="text-xs leading-relaxed text-muted">Research the prospect first (Companies → Research) for a specific deck. With an open pitch, its email and proposal are used too.</p>
        </form>
      </SideSheet>
    </>
  );
}
