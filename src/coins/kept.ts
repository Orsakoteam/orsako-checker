import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { Period } from "../reasons/types.ts";

export type Coin = { symbol: string; name: string };
/** One reading a day of the money in every pool we follow, in dollars. `links` leads to the biggest pool of each coin. */
export type CoinFile = { coins: Record<string, Coin>; links: Record<string, string>; days: Record<string, Record<string, number>> };

const EMPTY: CoinFile = { coins: {}, links: {}, days: {} };
const path = new URL("../../state/coins.json", import.meta.url), draft = new URL("../../state/coins.json.new", import.meta.url);
/** Days compared with, how many of them must have a reading, and how long readings are kept. */
const BEFORE = 30, ENOUGH = 7, KEEP_DAYS = 400;

let cached: { time: number; file: CoinFile } | undefined;
/** Read again only when the daily job has written it. */
export function keptCoins(): CoinFile {
  try {
    const time = statSync(path).mtimeMs;
    if (cached?.time !== time) cached = { time, file: JSON.parse(readFileSync(path, "utf8")) as CoinFile };
    return cached.file;
  } catch {
    return cached?.file ?? EMPTY;
  }
}

/** Adds one day. The first reading of a day stays, so a day that was judged does not change later. */
export function addDay(file: CoinFile, day: string, read: { address: string; coin: Coin; cash: number; link?: string }[]): CoinFile {
  if (file.days[day] || !read.length) return file;
  const oldest = new Date(Date.parse(day) - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  return {
    coins: { ...file.coins, ...Object.fromEntries(read.map((r) => [r.address, r.coin])) },
    links: { ...file.links, ...Object.fromEntries(read.flatMap((r) => (r.link ? [[r.address, r.link]] : []))) },
    days: { ...Object.fromEntries(Object.entries(file.days).filter(([d]) => d >= oldest)), [day]: Object.fromEntries(read.map((r) => [r.address, Math.round(r.cash)])) },
  };
}

export function saveCoins(file: CoinFile): void {
  mkdirSync(new URL(".", path), { recursive: true });
  writeFileSync(draft, JSON.stringify(file));
  renameSync(draft, path);
}

/** The history of one coin. Each day is compared with the average of the 30 days before it. */
export function toDays(file: CoinFile, address: string): Period[] {
  const list = Object.entries(file.days).filter(([, read]) => read[address] !== undefined).map(([day, read]) => ({ day, usd: read[address]! })).sort((a, b) => a.day.localeCompare(b.day));
  return list.map(({ day, usd }, i) => {
    const from = new Date(Date.parse(day) - BEFORE * 86_400_000).toISOString().slice(0, 10), before = list.slice(0, i).filter((x) => x.day >= from);
    const usual = before.length >= ENOUGH ? before.reduce((sum, x) => sum + x.usd, 0) / before.length : 0;
    return { end: day, knownOn: day, usd, ...(usual > 0 ? { growthPct: (usd / usual - 1) * 100 } : {}), proofUrl: file.links[address] ?? `https://dexscreener.com/robinhood/${address}` };
  });
}
