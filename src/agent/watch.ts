import type { Period, Reason, Status, Verdict } from "../reasons/types.ts";
import { context } from "../reasons/context.ts";
import { judge } from "../reasons/judge.ts";
import { sourceId } from "../reasons/fetch.ts";
import { writeNote, type Ask, type Note } from "./writer.ts";

export type Diary = { seen: Record<string, Status>; notes: Note[] };
/** Status of a reason on the board, so the agent and the bots never disagree in public. */
export type OnChain = (reason: Reason) => Promise<Status>;

/**
 * Adds a note for every reason whose status changed. On the first look, only reasons that are
 * not Alive get one. Missing data is not news: UNKNOWN is skipped and the last status is kept.
 */
export async function watch(reasons: Reason[], periods: Map<string, Period[]>, diary: Diary, today: string, onChain: OnChain, ask?: Ask) {
  const seen = { ...diary.seen };
  // Notes from before they had a context only repeated the status, so those are written once more.
  const old = new Map(diary.notes.filter((n) => n.context === undefined).map((n) => [n.id, n]));
  const fresh: Note[] = [];
  const warnings: string[] = [];
  for (const r of reasons) {
    const verdict: Verdict = judge(r, periods.get(sourceId(r.evidence)) ?? [], today);
    const before = seen[r.id] ?? null;
    const again = verdict.status === before && old.get(r.id)?.status === before ? old.get(r.id) : undefined;
    if (verdict.status === "UNKNOWN" || (verdict.status === before && !again)) continue;
    if (verdict.status !== "EXPIRED") {
      const board = await onChain(r);
      if (board !== verdict.status) {
        warnings.push(`${r.id}: we say ${verdict.status}, the board says ${board}. Held back. Run board:publish first.`);
        continue;
      }
    }
    if (before !== null || verdict.status !== "ALIVE") {
      const { note, rejected } = await writeNote(r, verdict, again ? again.before : before, again?.day ?? today, ask, context(r, periods.get(sourceId(r.evidence)) ?? [], verdict.status, today));
      if (rejected) warnings.push(`${r.id}: AI text not used, ${rejected}`);
      fresh.push(note);
    }
    seen[r.id] = verdict.status;
  }
  return { diary: { seen, notes: [...diary.notes.filter((n) => !fresh.some((f) => f.id === n.id && f.day === n.day)), ...fresh] }, fresh, warnings };
}
