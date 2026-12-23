import { toPeriods, toQuarters, toYears } from "../reasons/sec.ts";
import type { Period, SecFact } from "../reasons/types.ts";
import type { Get } from "./get.ts";

/** Companies tag the same thing in different ways. The tag with the newest quarter wins, then the order here. */
export const STOCK_MEASURES = {
  revenue: { name: "revenue", tags: ["Revenues", "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax"], ifrs: ["Revenue", "RevenueFromContractsWithCustomers"] },
  netIncome: { name: "net income", tags: ["NetIncomeLoss", "ProfitLoss"], ifrs: ["ProfitLossAttributableToOwnersOfParent", "ProfitLoss"] },
  operatingIncome: { name: "operating income", tags: ["OperatingIncomeLoss"], ifrs: ["ProfitLossFromOperatingActivities"] },
  grossProfit: { name: "gross profit", tags: ["GrossProfit"], ifrs: ["GrossProfit"] },
  operatingCashFlow: { name: "operating cash flow", tags: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"], ifrs: ["CashFlowsFromUsedInOperatingActivities"] },
  infrastructureSpending: { name: "infrastructure spending", tags: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"], ifrs: ["PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"] },
  research: { name: "research spending", tags: ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"], ifrs: ["ResearchAndDevelopmentExpense"] },
  buybacks: { name: "share buybacks", tags: ["PaymentsForRepurchaseOfCommonStock"], ifrs: ["PaymentsToAcquireOrRedeemEntitysShares"] },
} as const;
export type StockMeasure = keyof typeof STOCK_MEASURES;
export type Series = { tag: string; periods: Period[]; every?: "year"; currency?: string };
type Facts = { facts?: Record<string, Record<string, { units?: Record<string, SecFact[]> }>> };

/** One tag can come in several currencies. Alibaba adds a dollar copy of its newest year only, so the currency with the most facts is the real one. */
function readTag(units: Record<string, SecFact[]>, tag: string, cik: number): Series[] {
  const found = Object.entries(units).filter(([unit]) => /^[A-Z]{3}$/.test(unit)).flatMap(([unit, facts]) => {
    const quarters = toQuarters(facts), years = toYears(facts), q = quarters.at(-1)?.end ?? "", y = years.at(-1)?.end ?? "";
    // Quarters say more, but a few loose ones are no use when only whole years are current.
    const yearly = y > q || (y !== "" && y === q && quarters.length < 5);
    const periods = toPeriods(yearly ? years : quarters, cik);
    return periods.length ? [{ size: facts.length, series: { tag, periods, ...(yearly ? { every: "year" as const } : {}), ...(unit === "USD" ? {} : { currency: unit }) } }] : [];
  });
  return found.sort((a, b) => b.series.periods.at(-1)!.end.localeCompare(a.series.periods.at(-1)!.end) || b.size - a.size).slice(0, 1).map((x) => x.series);
}

/** Reads every measure of one company from a single SEC file. `preferred` are tags already used on the site and the board. */
export async function loadCompany(get: Get, cik: number, preferred: ReadonlySet<string>): Promise<Partial<Record<StockMeasure, Series>>> {
  const { facts } = (await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`)) as Facts;
  const out: Partial<Record<StockMeasure, Series>> = {};
  for (const [measure, m] of Object.entries(STOCK_MEASURES) as [StockMeasure, { tags: readonly string[]; ifrs: readonly string[] }][]) {
    const found = [
      ...m.tags.flatMap((tag) => readTag(facts?.["us-gaap"]?.[tag]?.units ?? {}, tag, cik)),
      ...m.ifrs.flatMap((tag) => readTag(facts?.["ifrs-full"]?.[tag]?.units ?? {}, `ifrs-full/${tag}`, cik)),
    ];
    const newest = found.map((s) => s.periods.at(-1)!.end).sort().at(-1);
    const current = found.filter((s) => s.periods.at(-1)!.end === newest);
    const best = current.find((s) => preferred.has(s.tag)) ?? current[0];
    if (best) out[measure] = best;
  }
  return out;
}
