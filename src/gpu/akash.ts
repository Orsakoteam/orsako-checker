import type { Get } from "../catalog/get.ts";
import type { Period } from "../reasons/types.ts";
import { ALL, GPUS, type Gpu } from "./gpus.ts";
import { toWeeks, type Reading } from "./weeks.ts";

// Akash is an open network where anyone can rent out GPUs. Leases are recorded on its own chain.
export const API = "https://console-api.akash.network";
export const PRICES = `${API}/v1/gpu-prices`;
const RENTED = `${API}/v1/graph-data/activeGPU`;
const DAY = 86_400_000;

type Price = { min: number; max: number; med: number; avg: number; weightedAverage?: number };
type PriceRow = { vendor: string; model: string; ram: string; availability: { total: number; available: number }; price: Price | null };
export type AkashPrices = { models: PriceRow[] };

/** All offers for one card. The price is what a typical card costs, weighted by how many cards ask that price. */
export function readPrice(body: AkashPrices, gpu: Gpu): { price: number; from: number; to: number; free: number; total: number } | undefined {
  const rows = body.models.filter((m) => m.vendor === "nvidia" && m.model === gpu.akash?.model && m.ram === gpu.akash.ram && m.price && (m.price.weightedAverage ?? m.price.avg) > 0 && m.availability.total > 0);
  const total = rows.reduce((n, m) => n + m.availability.total, 0);
  if (!total) return undefined;
  return {
    price: rows.reduce((sum, m) => sum + (m.price!.weightedAverage ?? m.price!.avg) * m.availability.total, 0) / total,
    from: Math.min(...rows.map((m) => m.price!.min)), to: Math.max(...rows.map((m) => m.price!.max)),
    free: rows.reduce((n, m) => n + m.availability.available, 0), total,
  };
}

/** Prices by day and card, as kept in data/gpu-prices.json and state/gpu-prices.json. */
export type Kept = Record<string, { proof: string; prices: Record<string, number> }>;
export function readKept(body: AkashPrices): Record<string, number> {
  return Object.fromEntries(GPUS.flatMap((g) => {
    const p = readPrice(body, g);
    return p && p.price < 100 ? [[g.slug, Number(p.price.toFixed(4))]] : [];
  }));
}
export const priceWeeks = (kept: Kept, slug: string, today: string): Period[] =>
  toWeeks(Object.entries(kept).flatMap(([day, k]): Reading[] => (k.prices[slug] === undefined ? [] : [{ day, value: k.prices[slug], proof: k.proof }])), today);

/** How many GPUs were rented each day. A week needs four days, so that one bad day cannot decide it. */
export async function rentedWeeks(get: Get, slug: string, today: string): Promise<Period[]> {
  const day = (x: { date: string }) => x.date.slice(0, 10);
  if (slug === ALL) {
    const body = (await get(RENTED)) as { snapshots: { date: string; value: number }[] };
    return toWeeks(body.snapshots.map((s) => ({ day: day(s), value: s.value, proof: RENTED })), today, 4).slice(-60);
  }
  const gpu = GPUS.find((g) => g.slug === slug);
  if (!gpu?.akash) return [];
  const where = `${API}/v1/gpu-breakdown?vendor=nvidia&model=${gpu.akash.model}`;
  const from = new Date(Date.parse(today) - 364 * DAY).toISOString().slice(0, 10);
  const body = (await get(`${where}&startDate=${from}&endDate=${today}`)) as { date: string; leasedGpus: number }[];
  return toWeeks(body.map((r) => {
    const d = day(r);
    return { day: d, value: r.leasedGpus, proof: `${where}&startDate=${d}&endDate=${d}` };
  }), today, 4);
}
