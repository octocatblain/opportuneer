"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { confirmAlert } from "@/components/alerts";
import { BusyScreen } from "@/components/busy-screen";

/** `watch`: the task holds the account's generation lock, so the screen can also close itself when the server reports it finished. */
export type Blocking = { title: string; detail?: string; watch?: boolean };

export function SubmitButton({
  children,
  pending,
  className,
  confirm: confirmMessage,
  disabled,
  blocking,
  name,
  value,
  formAction,
  title,
  ariaLabel,
}: {
  disabled?: boolean;
  /** Optional name/value sent with the form when this button submits it (for forms with several submit buttons). */
  name?: string;
  value?: string;
  /** Submit the form to a different action than the form's own (a second button in the same form). */
  formAction?: (formData: FormData) => void | Promise<void>;
  title?: string;
  ariaLabel?: string;
  children: React.ReactNode;
  pending?: string;
  className?: string;
  /** If set, the user must confirm in an alert before the form submits. */
  confirm?: string;
  /** For slow tasks: while pending, lock the whole app behind a right-hand sheet. */
  blocking?: Blocking;
}) {
  const { pending: formPending, data } = useFormStatus();
  // With several submit buttons in one form, only the one that was pressed shows its pending text and sheet.
  const router = useRouter();
  const [released, setReleased] = useState(false);
  const [clicked, setClicked] = useState(false);
  const isPending = formPending && (formAction ? clicked : !name || !data || data.get(name) === value);
  useEffect(() => {
    if (!isPending) setReleased(false);
    if (!formPending) setClicked(false);
  }, [isPending, formPending]);
  return (
    <>
      <button
        type="submit"
        name={name}
        value={value}
        formAction={formAction}
        title={title}
        aria-label={ariaLabel}
        aria-busy={isPending || undefined}
        disabled={formPending || disabled}
        className={className}
        onClick={(e) => {
          if (formAction) setClicked(true);
          if (!confirmMessage) return;
          const btn = e.currentTarget;
          const form = btn.form;
          if (btn.dataset.confirmed) {
            delete btn.dataset.confirmed;
            return;
          }
          e.preventDefault();
          void confirmAlert(confirmMessage).then((yes) => {
            if (!yes || !form) return;
            btn.dataset.confirmed = "1";
            form.requestSubmit(btn);
          });
        }}
      >
        {isPending ? (pending ?? "Working…") : children}
      </button>
      {isPending && !released && blocking && (
        <BusyScreen
          title={blocking.title}
          detail={blocking.detail}
          onFree={
            blocking.watch
              ? () => {
                  // The server finished but the form never reported back: let the user in and show the new drafts.
                  setReleased(true);
                  router.refresh();
                }
              : undefined
          }
        />
      )}
    </>
  );
}
