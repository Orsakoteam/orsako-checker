import { amountText, per } from "./judge.ts";
import type { Period, Reason, Status } from "./types.ts";

/**
 * What the status does not say: the number before, how often the condition held lately, and what
 * the next number decides. Only counted from the periods, so it never guesses at a cause.
 */
export function context(reason: Reason, periods: Period[], status: Status, today: string): string {
  const span = per(reason.evidence), usd = reason.test.metric === "usd";
  const known = periods.filter((p) => p.knownOn <= today).map((p) => ({ n: usd ? p.usd : p.growthPct })).filter((p): p is { n: number } => p.n !== undefined).slice(-12);
  if (known.length < 3 || status === "UNKNOWN" || status === "EXPIRED") return "";
  const text = (n: number) => (usd ? amountText(reason.evidence, n) : `${n > 0 ? "+" : ""}${n.toFixed(1)}%`);
  const last = known.at(-1)!.n, before = known.at(-2)!.n, met = known.filter((p) => p.n > reason.test.above).length;
  const lower = known.slice(0, -1).toReversed().findIndex((p) => p.n <= last), past = lower === -1 ? known.length : lower + 1;
  const first = last < before && past >= 4 ? `That is the lowest ${usd ? "" : "reading "}in ${past} ${span}s.` : `The ${span} before was ${text(before)}.`;
  const held = met === known.length ? `The condition held in all of the last ${known.length} ${span}s.` : `The condition held in ${met} of the last ${known.length} ${span}s.`;
  const next = status === "WEAKENED" ? `If the next ${span} misses too, the reason is dead.` : status === "ALIVE" && before <= reason.test.above ? `The ${span} before missed the condition.` : "";
  return [first, held, next].filter(Boolean).join(" ");
}
