/**
 * One long AI generation per account at a time (in this server process). It stops a second click, a reload or another
 * tab from starting a duplicate run (and a duplicate credit charge), and lets every tab see what the running task is doing.
 * A lock older than MAX_MS is treated as dead, so a crashed run can never block an account for good.
 */
type Busy = { startedAt: number; label: string; stage?: string; step?: number; total?: number };
const g = globalThis as unknown as { __opportuneerBusy?: Map<string, Busy> };
const running = (g.__opportuneerBusy ??= new Map<string, Busy>());
const MAX_MS = 10 * 60_000;

export function getBusy(userId: string): Busy | null {
  const b = running.get(userId);
  if (!b) return null;
  if (Date.now() - b.startedAt > MAX_MS) {
    running.delete(userId);
    return null;
  }
  return b;
}

/** Take the account's lock, or throw a readable error if a generation is already running. Returns the release function. */
export function startBusy(userId: string, label: string): () => void {
  if (getBusy(userId)) throw new Error("A generation is already running for your account. Wait for it to finish, then try again.");
  const mine: Busy = { startedAt: Date.now(), label };
  running.set(userId, mine);
  return () => {
    if (running.get(userId) === mine) running.delete(userId);
  };
}

/** Report where the running task is, e.g. ("Writing the cover letter", 2, 3). No-op when nothing is running. */
export function setBusyStage(userId: string, stage: string, step?: number, total?: number) {
  const b = getBusy(userId);
  if (b) Object.assign(b, { stage, step, total });
}
