import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/auth";

/** Adding a job is a right-hand sidebar; old links land on the jobs list with it open. */
export default async function AddJob() {
  await requireWorkspace("app");
  redirect("/app/jobs?add=1");
}
