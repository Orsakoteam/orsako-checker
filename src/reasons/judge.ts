// This file also runs in the browser, so a user's reasons never leave the device.
// Keep it free of imports other than types.
import type { Evidence, Period, Reason, Verdict } from "./types.ts";

/** Days after a period ends before its data counts as missing. SEC filings take weeks, chain data takes a day. */
export const STALE_DAYS = { sec: 200, llama: 45, twse: 50, akash: 21, pool: 5 } as const;
/** A yearly report comes up to four months after the year ends, so the one before it stays the newest for 16 months. */
const staleDays = (e: Evidence) => (e.source === "sec" && e.every === "year" ? 500 : STALE_DAYS[e.source]);

/** How long one period of this evidence is. */
export const per = (e: Evidence): "quarter" | "year" | "month" | "week" | "day" => (e.source === "sec" ? (e.every ?? "quarter") : e.source === "akash" ? "week" : e.source === "pool" ? "day" : "month");
/** Said next to numbers that an AI easily misreads: four years taken for one, or a price taken for a total. */
export const yearNote = (e: Evidence): { note?: string } =>
  per(e) === "year" ? { note: "Each number is a whole year. last(usd) is the newest year, and sum(usd,4) adds four years." }
  : e.source === "akash" ? { note: `Each number is a weekly average: ${e.unit === "hour" ? "dollars to rent one GPU for one hour" : "how many GPUs were rented, not dollars"}. Use avg, not sum. Akash is one open network, not the whole market.` } : {};
/** Set only when the numbers are not in dollars. */
export const currencyOf = (e: Evidence): string | undefined => (e.source === "sec" || e.source === "twse" ? e.currency : undefined);

/**
 * Decides a reason from the numbers alone. Same numbers and same date always give the
 * same verdict.
 *
 * History counts from the last period known on registration day. A reason that dies stays
 * dead, even if later periods recover.
 */
export function judge(reason: Reason, periods: Period[], today: string): Verdict {
  const known = periods.filter((p) => p.knownOn <= today);
  const latest = known.at(-1);
  if (!latest) return { status: "UNKNOWN", why: "No usable data yet." };

  const currency = currencyOf(reason.evidence);
  if (currency && reason.test.metric === "usd") return { status: "UNKNOWN", why: `${reason.evidence.name} reports in ${currency}, so an amount in dollars cannot be checked. Growth can.` };

  const baseline = known.findLastIndex((p) => p.knownOn <= reason.registeredOn);
  let failures = 0;
  let verdict: Verdict | undefined;

  for (const period of known.slice(Math.max(baseline, 0))) {
    if (period.knownOn > reason.expiresOn) break;
    const measured = reason.test.metric === "usd" ? period.usd : period.growthPct;
    if (measured === undefined) return { status: "UNKNOWN", why: `Nothing to compare ${period.end} with.`, period };

    const holds = measured > reason.test.above;
    failures = holds ? 0 : failures + 1;
    const why = describe(reason, measured, period);
    if (failures >= reason.failuresToKill) return { status: "DEAD", why, measured, period };
    verdict = { status: holds ? "ALIVE" : "WEAKENED", why, measured, period };
  }

  if (today > reason.expiresOn) return { ...verdict, status: "EXPIRED", why: `Expired on ${reason.expiresOn}.` };
  if ((Date.parse(today) - Date.parse(latest.end)) / 86_400_000 > staleDays(reason.evidence))
    return { status: "UNKNOWN", why: `The latest data ends ${latest.end}, which is too old to judge.` };
  return verdict ?? { status: "UNKNOWN", why: "No period to judge yet." };
}

/** A reason kept on this day is judged on the two newest numbers that can be compared. Without two of them it is `today`. */
export const beforeLastTwo = (periods: Period[], today: string): string => periods.filter((p) => p.knownOn <= today && p.growthPct !== undefined).at(-2)?.knownOn ?? today;

/** A coin has a new number every day. Only a day on which a quarter of its pool money is gone, against the best day of the week before, is worth a message. */
const DROP = 0.75;
/** The end of the newest such day, or of the first day when there was none. */
export const lastDrop = (periods: Period[]): string | undefined =>
  (periods.findLast((p, i) => i > 0 && p.usd < DROP * Math.max(...periods.slice(Math.max(0, i - 7), i).map((x) => x.usd))) ?? periods[0])?.end;

/**
 * About when the next number comes out: one period later, with the delay this source had before.
 * A quarter takes the delay of the same quarter a year ago, because yearly reports come out later.
 */
export function nextOn(e: Evidence, periods: Period[]): string | undefined {
  const last = periods.at(-1), before = periods.at(-2);
  if (!last || !before) return undefined;
  const DAY = 86_400_000, delay = (p: Period) => (Date.parse(p.knownOn) - Date.parse(p.end)) / DAY;
  const year = per(e) === "quarter" ? periods.at(-4) : undefined, usual = year && delay(year) > 0 && delay(year) < 120 ? delay(year) : delay(last);
  const length = { quarter: 91, year: 365, month: 30, week: 7, day: 1 }[per(e)];
  return new Date(Date.parse(last.end) + (length + usual) * DAY).toISOString().slice(0, 10);
}

/** `$5.00M`, or `TWD 561.91B` when a currency is given. */
export function moneyText(n: number, currency?: string): string {
  const sign = `${n < 0 ? "-" : ""}${currency ? `${currency} ` : "$"}`;
  for (const [size, unit] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]] as const)
    if (Math.abs(n) >= size) return `${sign}${(Math.abs(n) / size).toFixed(2)}${unit}`;
  return `${sign}${Math.abs(n).toFixed(0)}`;
}
export const usdText = (n: number): string => moneyText(n);
/** An amount as this evidence counts it: `$2.56 an hour`, `49.3 GPUs`, or money. */
export const amountText = (e: Evidence, n: number): string =>
  e.source !== "akash" ? moneyText(n, currencyOf(e)) : e.unit === "hour" ? `$${n.toFixed(2)} an hour` : `${Number(n.toFixed(1))} GPUs`;

function describe(reason: Reason, measured: number, period: Period): string {
  const { above, metric } = reason.test;
  const what = `${reason.evidence.name} ${reason.evidence.measure}`;
  const was = /^(fees|share buybacks|GPUs)/.test(reason.evidence.measure) ? "were" : "was";
  const span = reason.evidence.source === "pool" ? `the reading of ${period.end}` : `the ${per(reason.evidence)} ending ${period.end}`;
  const amount = (n: number) => amountText(reason.evidence, n).replace(" GPUs", "");
  if (metric === "usd") return `${what} in ${span} ${was} ${amount(measured)}. The reason needs more than ${amount(above)}.`;
  const against = { sec: "a year earlier", twse: "the same month a year earlier", llama: "its daily average for the three months before", akash: "the average of the 13 weeks before", pool: "its average for the 30 days before" }[reason.evidence.source];
  const change = `${measured < 0 ? "down" : "up"} ${Math.abs(measured).toFixed(1)}% on ${against}`;
  const needs = above < 0 ? `a fall of less than ${-above}%` : above === 0 ? "growth" : `growth above ${above}%`;
  return `${what} in ${span} ${was} ${change}. The reason needs ${needs}.`;
}
