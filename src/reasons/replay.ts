// Runs a reason again over the past: when would it have died, and what was the price then?
// Runs in the browser too. Keep it free of imports other than types and the judge.
import { judge } from "./judge.ts";
import type { Period, Reason } from "./types.ts";

const DAY = 86_400_000;
const later = (day: string, days: number) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);

/** One price for each day, oldest first. A day without a price is null. */
export type Prices = { first: string; usd: (number | null)[] };
export type Exit = { day: string; price: number; changePct: number };
export type Replay = {
  start: { day: string; price: number };
  /** Sold because the reason died. `died` is the day the number came out, the sale is after the notice. */
  reason?: Exit & { died: string; period: string };
  /** Sold because the price fell by `stopPct` from the start. */
  stop?: Exit;
  /** Never sold. */
  hold: Exit;
};

export const NOTICE_DAYS = 1;

/**
 * Only numbers that were out on a day count for that day, so the replay knows nothing the holder could not know.
 * Fees and the difference between buying and selling prices are left out for all three.
 */
export function replay(reason: Pick<Reason, "asset" | "statement" | "evidence" | "test" | "failuresToKill">, periods: Period[], prices: Prices, from: string, stopPct: number): Replay | undefined {
  const last = later(prices.first, prices.usd.length - 1);
  /** The first price on that day or after it. */
  const at = (day: string) => {
    for (let i = Math.max(0, Math.round((Date.parse(day) - Date.parse(prices.first)) / DAY)); i < prices.usd.length; i++) {
      const price = prices.usd[i];
      if (price) return { day: later(prices.first, i), price };
    }
    return undefined;
  };
  const start = at(from);
  if (!start) return undefined;
  const exit = (x: { day: string; price: number }): Exit => ({ ...x, changePct: (x.price / start.price - 1) * 100 });

  const written: Reason = { ...reason, id: "replay", registeredOn: start.day, expiresOn: later(last, 1) };
  // A reason that is false on the first day is no reason to buy, so there is nothing to replay.
  if (judge(written, periods, start.day).status !== "ALIVE") return undefined;
  const verdict = judge(written, periods, last);
  const died = verdict.status === "DEAD" ? verdict.period : undefined;
  const sold = died && at(later(died.knownOn, NOTICE_DAYS));

  let stop: Exit | undefined;
  for (let i = Math.round((Date.parse(start.day) - Date.parse(prices.first)) / DAY) + 1; i < prices.usd.length && !stop; i++) {
    const price = prices.usd[i];
    if (price && price <= start.price * (1 - stopPct / 100)) stop = exit({ day: later(prices.first, i), price });
  }
  let end = prices.usd.length - 1;
  while (!prices.usd[end]) end--;
  return {
    start,
    ...(died && sold ? { reason: { ...exit(sold), died: died.knownOn, period: died.end } } : {}),
    ...(stop ? { stop } : {}),
    hold: exit({ day: later(prices.first, end), price: prices.usd[end]! }),
  };
}
