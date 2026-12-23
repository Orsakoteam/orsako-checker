import { encodeFunctionData, type Address, type Hex } from "viem";
import { STALE_DAYS } from "../reasons/judge.ts";
import type { Evidence, Period } from "../reasons/types.ts";
import { boardAbi } from "./abi.ts";
import { boardId, fromDay, listSources, toDay, toPpm, type Reader } from "./read.ts";

export type SourceData = { key: string; evidence: Evidence; periods: Period[] };
type Existing = Awaited<ReturnType<typeof listSources>>;

const NO_GROWTH = -(2n ** 63n);
/** Periods written when a source is new. Later runs only add what is newer. */
const FIRST_PERIODS = 4;
/** A jump this large is more often a broken source than real. Published numbers are permanent, so a person looks first. */
const MAX_JUMP = 10;

/** The owner adds sources, the publisher adds numbers. They can be different wallets. */
export type Call = { by: "owner" | "publisher"; data: Hex };
export type Roles = { owner: boolean; publisher: boolean };

export const looksWrong = (usd: number, before: number | undefined) =>
  usd <= 0 || (before !== undefined && before > 0 && (usd > before * MAX_JUMP || usd < before / MAX_JUMP));

/** The board stores whole numbers, so an hourly price goes on it for 1,000 hours. */
const scaleOf = (e: Evidence) => (e.source === "akash" && e.unit === "hour" ? 1000 : 1);
export const boardName = (e: Evidence) => `${e.name} ${e.measure}${e.source !== "akash" ? "" : e.unit === "hour" ? ", dollars per 1,000 hours" : ", number of GPUs"}`;

export const toChain = (p: Period, e: Evidence) => ({
  endDay: toDay(p.end),
  knownDay: toDay(p.knownOn),
  usd: BigInt(Math.round(p.usd * scaleOf(e))),
  growthPpm: p.growthPct === undefined ? NO_GROWTH : toPpm(p.growthPct),
});

/**
 * The calls that bring the board up to date, and warnings about numbers that no longer match
 * their source. Published numbers are never changed, so a mismatch needs a person to decide
 * whether to retire the source.
 */
export function planCalls(wanted: SourceData[], existing: Existing, roles: Roles = { owner: true, publisher: true }, force = false) {
  const calls: Call[] = [], lines: string[] = [], warnings: string[] = [], held: string[] = [];
  const onBoard = new Map(existing.map((s) => [s.key, s]));

  for (const { key, evidence, periods } of wanted) {
    const name = boardName(evidence), scale = scaleOf(evidence);
    const now = onBoard.get(key);
    if (now?.retired) continue;
    if (!now && !roles.owner) {
      held.push(`${name}: not on the board yet. Run board:publish with the owner wallet first.`);
      continue;
    }
    if (!now) {
      calls.push({ by: "owner", data: encodeFunctionData({ abi: boardAbi, functionName: "addSource", args: [key, name, STALE_DAYS[evidence.source]] }) });
      lines.push(`add    ${name}`);
    }

    for (const p of now?.periods ?? []) {
      const source = periods.find((x) => toDay(x.end) === p.endDay);
      const drift = source && Math.abs(source.usd * scale - Number(p.usd)) / Math.max(1, Math.abs(Number(p.usd)));
      if (drift === undefined || drift > 0.01)
        warnings.push(`${name}, period ending ${fromDay(p.endDay)}: the source ${drift === undefined ? "no longer has it" : `now differs by ${(drift * 100).toFixed(1)}%`}`);
    }

    if (!roles.publisher) continue;
    const last = now?.periods.at(-1);
    let fresh = last ? periods.filter((p) => toDay(p.end) > last.endDay) : periods.slice(-FIRST_PERIODS);
    const bad = force ? -1 : fresh.findIndex((p, i) => looksWrong(p.usd, i > 0 ? fresh[i - 1]!.usd : last && Number(last.usd) / scale));
    if (bad >= 0) {
      held.push(`${name}, period ending ${fresh[bad]!.end}: $${fresh[bad]!.usd} looks wrong. Check the source, then publish with --force.`);
      fresh = fresh.slice(0, bad);
    }
    if (fresh.length === 0) continue;
    calls.push({ by: "publisher", data: encodeFunctionData({ abi: boardAbi, functionName: "publish", args: [boardId(key), fresh.map((p) => toChain(p, evidence)), fresh.map((p) => p.proofUrl)] }) });
    lines.push(`update ${name}: ${fresh.map((p) => p.end).join(", ")}`);
  }
  return { calls, lines, warnings, held };
}

export const bundle = (calls: Call[]): Hex => encodeFunctionData({ abi: boardAbi, functionName: "multicall", args: [calls.map((c) => c.data)] });

/** The newest number of a source, back in dollars and percent. */
export function newestOf(s: Existing[number]): { end: string; usd: number; growthPct?: number } | undefined {
  const last = s.periods.at(-1);
  return last && { end: fromDay(last.endDay), usd: Number(last.usd), ...(last.growthPpm === NO_GROWTH ? {} : { growthPct: Number(last.growthPpm) / 10_000 }) };
}
export const readBoard = (client: Reader, board: Address | null): Promise<Existing> => (board ? listSources(client, board) : Promise.resolve([]));
