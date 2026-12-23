import type { Period, Quarter, SecFact } from "./types.ts";

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

export async function fetchFacts(cik: number, tag: string): Promise<SecFact[]> {
  const id = String(cik).padStart(10, "0");
  // Tags of foreign filers carry their taxonomy, as in "ifrs-full/Revenue".
  const [taxonomy, name] = tag.includes("/") ? tag.split("/", 2) : ["us-gaap", tag];
  const res = await fetch(`https://data.sec.gov/api/xbrl/companyconcept/CIK${id}/${taxonomy}/${name}.json`, {
    headers: { "User-Agent": process.env["SEC_USER_AGENT"] ?? "orsako-app/0.1" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`SEC returned ${res.status} for CIK ${cik} ${tag}`);
  const body = (await res.json()) as { units?: { USD?: SecFact[] } };
  return body.units?.USD ?? [];
}

/**
 * Turns SEC facts into single quarters.
 *
 * Many companies report cash flow only as a year-to-date total, and nobody files a
 * separate fourth quarter. Those quarters are the difference between two cumulative
 * totals that share a start date.
 *
 * Each quarter keeps the value filed first, so a later restatement never rewrites
 * history. When one filing gives both forms, the directly stated quarter wins.
 */
export function toQuarters(facts: SecFact[]): Quarter[] {
  const first = new Map<string, SecFact & { start: string }>();
  for (const f of facts) {
    if (!f.start || !/^(10-[QK]|6-K|20-F|40-F)/.test(f.form)) continue;
    const key = `${f.start}|${f.end}`;
    const seen = first.get(key);
    if (!seen || f.filed < seen.filed) first.set(key, { ...f, start: f.start });
  }

  const byStart = new Map<string, (SecFact & { start: string })[]>();
  for (const f of first.values()) byStart.set(f.start, [...(byStart.get(f.start) ?? []), f]);

  const direct: Quarter[] = [];
  const derived: Quarter[] = [];
  const isQuarter = (n: number) => n >= 80 && n <= 100;

  for (const group of byStart.values()) {
    group.sort((a, b) => a.end.localeCompare(b.end));
    group.forEach((f, i) => {
      const base = { end: f.end, filed: f.filed, accn: f.accn, form: f.form };
      if (isQuarter(days(f.start, f.end))) {
        direct.push({ ...base, usd: f.val });
        return;
      }
      const prev = group[i - 1];
      if (prev && isQuarter(days(prev.end, f.end))) derived.push({ ...base, usd: f.val - prev.val });
    });
  }

  const best = new Map<string, Quarter>();
  for (const q of [...direct, ...derived]) {
    const seen = best.get(q.end);
    if (!seen || q.filed < seen.filed) best.set(q.end, q);
  }
  return [...best.values()].sort((a, b) => a.end.localeCompare(b.end));
}

/** Whole years, for foreign companies that file no quarters. As with quarters, the value filed first stays. */
export function toYears(facts: SecFact[]): Quarter[] {
  const first = new Map<string, Quarter>();
  for (const f of facts) {
    const length = f.start ? days(f.start, f.end) : 0;
    if (length < 350 || length > 380 || !/^[24]0-F/.test(f.form)) continue;
    const seen = first.get(f.end);
    if (!seen || f.filed < seen.filed) first.set(f.end, { end: f.end, usd: f.val, filed: f.filed, accn: f.accn, form: f.form });
  }
  return [...first.values()].sort((a, b) => a.end.localeCompare(b.end));
}

/** The quarter one year earlier. Fiscal calendars drift by a few days, so match on a window. */
export function yearEarlier(quarters: Quarter[], q: Quarter): Quarter | undefined {
  return quarters.find((p) => Math.abs(days(p.end, q.end) - 365) <= 10);
}

export function proofUrl(cik: number, accn: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replaceAll("-", "")}/${accn}-index.htm`;
}

export function toPeriods(quarters: Quarter[], cik: number): Period[] {
  return quarters.map((q) => {
    const before = yearEarlier(quarters, q);
    const growth = before && before.usd > 0 ? { growthPct: (q.usd / before.usd - 1) * 100 } : {};
    return { end: q.end, knownOn: q.filed, usd: q.usd, ...growth, proofUrl: proofUrl(cik, q.accn) };
  });
}
