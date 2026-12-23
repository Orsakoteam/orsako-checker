import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Kept } from "./akash.ts";

const at = (path: string) => new URL(`../../${path}`, import.meta.url);
const read = (path: string): Kept => {
  try {
    return JSON.parse(readFileSync(at(path), "utf8")) as Kept;
  } catch {
    return {};
  }
};
/** Akash shows only today's prices, so we keep one reading a day. The older ones come from web.archive.org. */
export const keptPrices = (): Kept => ({ ...read("data/gpu-prices.json"), ...read("state/gpu-prices.json") });

/** Keeps the first reading of a day, so a week that was judged does not change later. */
export function keep(day: string, prices: Record<string, number>, proof: string): boolean {
  const list = read("state/gpu-prices.json");
  if (list[day] || Object.keys(prices).length === 0) return false;
  mkdirSync(at("state"), { recursive: true });
  writeFileSync(at("state/gpu-prices.json.new"), JSON.stringify({ ...list, [day]: { proof, prices } }));
  renameSync(at("state/gpu-prices.json.new"), at("state/gpu-prices.json"));
  return true;
}
