import { PRICES, readKept, type AkashPrices } from "../src/gpu/akash.ts";
import { keep } from "../src/gpu/kept.ts";

// Akash shows only today's prices, so this keeps one reading a day in state/gpu-prices.json.
const day = new Date().toISOString().slice(0, 10);
const res = await fetch(PRICES, { signal: AbortSignal.timeout(60_000) });
if (!res.ok) throw new Error(`Akash returned ${res.status}`);
const prices = readKept((await res.json()) as AkashPrices);
if (Object.keys(prices).length === 0) throw new Error("Akash sent no price we follow");
// The archive's address with a day in it opens the copy saved closest to that day.
const saved = keep(day, prices, `https://web.archive.org/web/${day.replaceAll("-", "")}/${PRICES}`);
console.log(saved ? `kept ${Object.entries(prices).map(([gpu, usd]) => `${gpu} $${usd}`).join(", ")}` : `already have ${day}`);
