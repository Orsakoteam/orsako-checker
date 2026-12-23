import type { Period } from "../reasons/types.ts";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** One reading: the day it is about, the number, and where it can be seen. */
export type Reading = { day: string; value: number; proof: string };

/** Weeks compared with, and how many of them must have a reading. */
const BEFORE = 13, ENOUGH = 8;

/**
 * Turns daily readings into whole weeks, Monday to Sunday. A week's number is the average of its
 * readings, and its growth compares it with the average of the 13 weeks before it. The week that
 * is not over yet is left out.
 */
export function toWeeks(readings: Reading[], today: string, least = 1): Period[] {
  const weeks = new Map<number, Map<string, Reading>>();
  for (const r of readings) {
    if (!Number.isFinite(r.value) || r.value < 0) continue;
    // 1970-01-01 was a Thursday.
    const week = Math.floor((Date.parse(r.day) / DAY + 3) / 7);
    weeks.set(week, (weeks.get(week) ?? new Map<string, Reading>()).set(r.day, r));
  }
  const average = new Map<number, number>();
  const out: Period[] = [];
  for (const [week, days] of [...weeks].sort(([a], [b]) => a - b)) {
    const end = iso((week * 7 + 3) * DAY);
    if (end >= today || days.size < least) continue;
    const list = [...days.values()], usd = list.reduce((sum, r) => sum + r.value, 0) / list.length;
    average.set(week, usd);
    const before = Array.from({ length: BEFORE }, (_, i) => average.get(week - 1 - i)).filter((x) => x !== undefined);
    const usual = before.length >= ENOUGH ? before.reduce((sum, x) => sum + x, 0) / before.length : 0;
    out.push({ end, knownOn: iso((week * 7 + 4) * DAY), usd, ...(usual > 0 ? { growthPct: (usd / usual - 1) * 100 } : {}), proofUrl: list.sort((a, b) => a.day.localeCompare(b.day)).at(-1)!.proof });
  }
  return out;
}
