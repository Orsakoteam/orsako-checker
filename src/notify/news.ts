// This file also runs in the visitor's browser, inside the service worker, where the reasons are.
import { judge, lastDrop } from "../reasons/judge.ts";
import type { Evidence, Period, Reason, Status } from "../reasons/types.ts";

/** A kept reason that is followed, with what the visitor was last told about it. */
export type Followed = { id: string; reason: Reason; status: Status; end: string; /** From a watched wallet, not from the kept reasons. */ wallet?: true };
type Numbers = { id: string; evidence: Evidence; periods: Period[] };

const same = (a: Evidence, b: Evidence) => a.source === b.source && a.name === b.name && a.measure === b.measure;

/** What to say about new numbers, and the list with the new state. No text when nothing is new. */
export function news(list: Followed[], sources: Numbers[], today: string): { title?: string; body?: string; list: Followed[] } {
  const lines: { short: string; long: string; why: string; changed: boolean }[] = [];
  const next = list.map((f) => {
    const s = sources.find((x) => x.id === f.id || same(x.evidence, f.reason.evidence)), end = s?.periods.at(-1)?.end;
    if (!s || !end) return f;
    const v = judge(f.reason, s.periods, today), changed = v.status !== f.status;
    const coin = f.reason.evidence.source === "pool";
    if (!changed && (coin ? lastDrop(s.periods)! : end) <= f.end) return f;
    const was = f.status.toLowerCase(), is = v.status.toLowerCase(), name = f.reason.asset;
    lines.push({ changed, why: v.why, short: changed ? `${name}: was ${was}, now ${is}` : `${name}: ${coin ? "pool money fell, " : ""}still ${is}`, long: changed ? `${name}: your reason was ${was} and is now ${is}` : `${name}: ${coin ? "its pool money fell" : "new number"}, your reason is still ${is}` });
    return { ...f, status: v.status, end };
  });
  if (!lines.length) return { list: next };
  if (lines.length === 1) return { title: lines[0]!.long, body: lines[0]!.why, list: next };
  lines.sort((a, b) => Number(b.changed) - Number(a.changed));
  const changed = lines.filter((l) => l.changed).length, more = lines.length - 4;
  return {
    title: changed ? `${changed === 1 ? "One" : changed} of your reasons changed` : `New numbers for ${lines.length} of your reasons`,
    body: [...lines.slice(0, 4).map((l) => l.short), ...(more > 0 ? [`and ${more} more`] : [])].join("\n"),
    list: next,
  };
}
