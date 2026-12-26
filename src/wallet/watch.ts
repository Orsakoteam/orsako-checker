// This file also runs in the browser, where the watched wallet is remembered.
import type { Status } from "../reasons/types.ts";

/** What a watched wallet held at the last look, by token address. No status when the token could not be judged. */
export type Seen = Record<string, { symbol: string; status?: Status }>;
export type Change = { symbol: string } & ({ what: "status"; was: Status; is: Status } | { what: "new"; is?: Status } | { what: "gone" });

const worse: Status[] = ["DEAD", "WEAKENED", "UNKNOWN", "EXPIRED", "ALIVE"];

/** What is different since the last look, the bad news first. `complete` is false when some tokens did not answer. */
export function changes(before: Seen, now: Seen, complete: boolean): Change[] {
  const out: Change[] = [];
  for (const [at, { symbol, status }] of Object.entries(now)) {
    const old = before[at];
    if (!old) out.push({ symbol, what: "new", ...(status ? { is: status } : {}) });
    else if (old.status && status && old.status !== status) out.push({ symbol, what: "status", was: old.status, is: status });
  }
  // A token that did not answer is not a token that was sold.
  if (complete) for (const [at, { symbol }] of Object.entries(before)) if (!now[at]) out.push({ symbol, what: "gone" });
  const rank = (c: Change) => (c.what === "status" ? worse.indexOf(c.is) : c.what === "new" ? 10 : 20);
  return out.sort((a, b) => rank(a) - rank(b) || a.symbol.localeCompare(b.symbol));
}

/** What to remember. A number that did not load this time keeps the status it had. */
export const remember = (before: Seen, now: Seen, complete: boolean): Seen => ({
  ...(complete ? {} : before),
  ...Object.fromEntries(Object.entries(now).map(([at, s]) => [at, { symbol: s.symbol, ...((s.status ?? before[at]?.status) ? { status: (s.status ?? before[at]!.status)! } : {}) }])),
});
