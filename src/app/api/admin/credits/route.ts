import { NextResponse, type NextRequest } from "next/server";
import { getUser, isSuper } from "@/lib/auth";
import { actionLabel } from "@/lib/credits";
import { ledgerWhere } from "@/lib/credits-admin";
import { db } from "@/lib/db";

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Quote everything; neutralise spreadsheet formulas in user-supplied text.
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

/** Admin: the credit ledger as CSV, with the same filters as the credits page (q, action, from, to). Includes each row's real AI cost. */
export async function GET(req: NextRequest) {
  const user = await getUser();
  if (!user || !isSuper(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const p = req.nextUrl.searchParams;
  const where = ledgerWhere({ q: p.get("q") ?? undefined, action: p.get("action") ?? undefined, from: p.get("from") ?? undefined, to: p.get("to") ?? undefined });
  const rows = await db.creditLedger.findMany({ where, orderBy: { createdAt: "desc" }, take: 50_000, include: { user: { select: { email: true } } } });
  const actual = rows.length
    ? await db.aiCall.groupBy({ by: ["ledgerId"], where: { ledgerId: { in: rows.map((r) => r.id) } }, _sum: { costKes: true } })
    : [];
  const cost = new Map(actual.map((a) => [a.ledgerId, Number(a._sum.costKes ?? 0)]));
  const actors = await db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))] } }, select: { id: true, email: true } });
  const actorEmail = new Map(actors.map((a) => [a.id, a.email]));
  const header = ["date", "email", "action", "label", "credits", "note", "estimated_kes", "actual_kes", "granted_by"];
  const lines = rows.map((r) =>
    [r.createdAt.toISOString(), r.user.email, r.action, actionLabel(r.action), r.credits, r.note, Number(r.costEstimateKes).toFixed(2), (cost.get(r.id) ?? 0).toFixed(2), r.actorId ? actorEmail.get(r.actorId) ?? r.actorId : ""].map(cell).join(","),
  );
  const body = [header.join(","), ...lines].join("\r\n");
  return new NextResponse(body, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="credit-ledger-${new Date().toISOString().slice(0, 10)}.csv"` },
  });
}
