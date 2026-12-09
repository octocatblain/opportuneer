"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuper } from "@/lib/auth";
import { db } from "@/lib/db";
import { removeFeedbackFiles } from "@/lib/feedback-files";

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

// Sending feedback (with attachments) is handled by POST /api/feedback.
// Credit grants, bulk grants and per-account limits are in credit-actions.ts.

/** Where an admin feedback action returns to: the same filtered list (same-site /admin/feedback path only). */
const backToList = (form: FormData): never => {
  const b = text(form, "back");
  revalidatePath("/app/admin", "layout"); // refreshes the sidebar badge too
  return redirect(b.startsWith("/app/admin/feedback") ? b : "/app/admin/feedback");
};

export async function deleteFeedbackAction(form: FormData) {
  await requireSuper();
  const id = text(form, "id");
  await db.feedback.deleteMany({ where: { id } });
  await removeFeedbackFiles([id]);
  backToList(form);
}

/** Admin: move a message between New, Read and Resolved. */
export async function setFeedbackStatusAction(form: FormData) {
  await requireSuper();
  const status = text(form, "status");
  if (["NEW", "READ", "RESOLVED"].includes(status)) await db.feedback.updateMany({ where: { id: text(form, "id") }, data: { status } });
  backToList(form);
}

/** Admin: save a private note on a message (and mark it read if it was still new). */
export async function saveFeedbackNoteAction(form: FormData) {
  await requireSuper();
  const id = text(form, "id");
  const adminNote = text(form, "note").slice(0, 2000) || null;
  await db.feedback.updateMany({ where: { id }, data: { adminNote } });
  await db.feedback.updateMany({ where: { id, status: "NEW" }, data: { status: "READ" } });
  backToList(form);
}

/** Admin: mark every new message as read. */
export async function markAllFeedbackReadAction(form: FormData) {
  await requireSuper();
  await db.feedback.updateMany({ where: { status: "NEW" }, data: { status: "READ" } });
  backToList(form);
}
