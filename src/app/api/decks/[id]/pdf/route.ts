import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { currentSession } from "@/lib/auth";
import { deckPdfFile } from "@/lib/pitch/decks";
import { isOwnerSession } from "@/lib/workspaces";

/** A deck's exported PDF: the owner's Google session only (My Workspace). Everyone else gets the same 404 as a missing file. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s || !isOwnerSession(s.user, s.method)) return new NextResponse("Not found", { status: 404 });
  const { id } = await params;
  const file = await deckPdfFile(s.user.id, id);
  if (!file) return new NextResponse("Not found", { status: 404 });
  try {
    const data = await fs.readFile(file);
    return new NextResponse(data, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${path.basename(file)}"`, "Cache-Control": "private, no-store" } });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
