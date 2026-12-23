import type { Period } from "../reasons/types.ts";
import { CatalogError } from "./get.ts";

/** US-traded shares of companies that report their revenue every month to the Taiwan Stock Exchange. */
export const TAIWAN: Record<string, string> = { TSM: "2330", UMC: "2303", ASX: "3711", CHT: "2412" };

export type TaiwanMonth = Record<string, { now: number; yearEarlier: number }>;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The exchange's own table of one month. It counts years from 1911. */
export const taiwanPage = (year: number, month: number) => `https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_${year - 1911}_${month}_0.html`;

/** Columns: code, name, this month, last month, the same month a year earlier. In thousands of Taiwan dollars. */
export function readTaiwanMonth(html: string): TaiwanMonth {
  const out: TaiwanMonth = {};
  for (const code of Object.values(TAIWAN)) {
    const at = html.search(new RegExp(`<td[^>]*>\\s*${code}\\s*</td>`, "i"));
    if (at < 0) continue;
    const cells = html.slice(at, at + 1500).replace(/<[^>]*>/g, "|").split("|").map((c) => c.trim()).filter(Boolean);
    const [now, , yearEarlier] = cells.slice(2, 5).map((c) => (/^\d{1,3}(,\d{3})*$/.test(c) ? Number(c.replaceAll(",", "")) * 1000 : NaN));
    if (now! > 0 && yearEarlier! >= 0) out[code] = { now: now!, yearEarlier: yearEarlier! };
  }
  return out;
}

export async function loadTaiwanMonths(page: (url: string) => Promise<TaiwanMonth>, code: string, today: string): Promise<Period[]> {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const list = await Promise.all(Array.from({ length: 14 }, async (_, i): Promise<Period[]> => {
    const first = new Date(Date.UTC(y, m - 2 - i, 1)), year = first.getUTCFullYear(), month = first.getUTCMonth() + 1;
    const url = taiwanPage(year, month);
    // The newest month has no page until the first company has reported.
    const row = (await page(url).catch((e: unknown) => {
      if (e instanceof CatalogError) return {} as TaiwanMonth;
      throw e;
    }))[code];
    if (!row) return [];
    const growth = row.yearEarlier > 0 ? { growthPct: (row.now / row.yearEarlier - 1) * 100 } : {};
    // The law gives companies until the 10th of the next month. The table does not say on which day each one reported.
    return [{ end: iso(Date.UTC(year, month, 0)), knownOn: iso(Date.UTC(year, month, 10)), usd: row.now, ...growth, proofUrl: url }];
  }));
  return list.flat().sort((a, b) => a.end.localeCompare(b.end));
}
