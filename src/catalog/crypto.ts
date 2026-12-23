import { toMonths } from "../reasons/llama.ts";
import type { Period } from "../reasons/types.ts";
import type { Get } from "./get.ts";

export const CRYPTO_MEASURES = {
  revenue: { name: "revenue", type: "dailyRevenue" },
  fees: { name: "fees paid by users", type: "dailyFees" },
  holdersRevenue: { name: "revenue paid to token holders", type: "dailyHoldersRevenue" },
} as const;
export type CryptoMeasure = keyof typeof CRYPTO_MEASURES;
export type Project = { slug: string; name: string; symbol: string | null; usd30d: number; chain?: boolean };

type Row = { name: string; displayName?: string; slug: string; parentProtocol?: string | null; protocolType?: string; total30d?: number | null };
type Lite = { protocols: { name: string; symbol?: string; parentProtocol?: string }[]; parentProtocols: { id: string; name: string }[] };
type Chain = { name: string; tokenSymbol?: string | null };

/** DefiLlama's address for a group of versions follows its current name. The group's own id can be an old name that no longer works. */
const address = (name: string) => name.toLowerCase().replaceAll(" ", "-").replaceAll("'", "");

/** Every project and chain with revenue data. Versions of one protocol are one project, as on DefiLlama. */
export async function loadProjects(get: Get): Promise<Project[]> {
  const [rows, lite, chains] = (await Promise.all([
    get("https://api.llama.fi/overview/fees?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true&dataType=dailyRevenue").then((x) => (x as { protocols: Row[] }).protocols),
    get("https://api.llama.fi/lite/protocols2?b=2"),
    get("https://api.llama.fi/v2/chains"),
  ])) as [Row[], Lite, Chain[]];
  const real = (s: string | null | undefined) => (s && s !== "-" ? s.toUpperCase() : null);
  const byName = new Map(lite.protocols.map((p) => [p.name, real(p.symbol)]));
  const byParent = new Map<string, string>();
  for (const p of lite.protocols) if (p.parentProtocol && real(p.symbol) && !byParent.has(p.parentProtocol)) byParent.set(p.parentProtocol, real(p.symbol)!);
  const parents = new Map(lite.parentProtocols.map((p) => [p.id, p.name]));
  const coins = new Map(chains.map((c) => [c.name, real(c.tokenSymbol)]));

  const out = new Map<string, Project>();
  for (const r of rows) {
    const parent = r.parentProtocol || null;
    const group = parent ? parents.get(parent) : undefined;
    const slug = group ? address(group) : parent ? parent.replace(/^parent#/, "") : r.slug;
    const seen = out.get(slug);
    if (seen) seen.usd30d += r.total30d ?? 0;
    else
      out.set(slug, {
        slug,
        name: parent ? (group ?? r.name) : (r.displayName ?? r.name),
        symbol: parent ? (byParent.get(parent) ?? null) : r.protocolType === "chain" ? (coins.get(r.name) ?? null) : (byName.get(r.name) ?? null),
        usd30d: r.total30d ?? 0,
        ...(!parent && r.protocolType === "chain" ? { chain: true } : {}),
      });
  }
  return [...out.values()].sort((a, b) => b.usd30d - a.usd30d);
}

export async function loadMonths(get: Get, slug: string, measure: CryptoMeasure): Promise<Period[]> {
  const body = (await get(`https://api.llama.fi/summary/fees/${encodeURIComponent(slug)}?dataType=${CRYPTO_MEASURES[measure].type}`)) as { totalDataChart?: [number, number][] };
  return toMonths(body.totalDataChart ?? [], slug);
}
