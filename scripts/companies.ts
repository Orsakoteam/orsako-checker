import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

// Builds data/companies.json: every company with a stock ticker and either a recent quarterly report,
// or a yearly report for foreign companies (forms 20-F and 40-F).
// Reads data.sec.gov and the SEC's search, at 6 requests a second (SEC allows 10). Safe to stop and run again.
export type Company = { cik: number; tickers: string[]; name: string };

const file = new URL("../data/companies.json", import.meta.url);
const progress = new URL("../cache/companies-progress.json", import.meta.url);
const headers = { "User-Agent": process.env["SEC_USER_AGENT"] ?? "orsako-app/0.1" };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`SEC returned ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt >= 4) throw new Error(`${url}: ${(e as Error).message}`);
      await wait(5_000 * 2 ** attempt);
    }
  }
}

const ago = (quarters: number) => {
  const n = new Date().getUTCFullYear() * 4 + Math.floor(new Date().getUTCMonth() / 3) - quarters;
  return `CY${Math.floor(n / 4)}Q${(n % 4) + 1}`;
};
const ciks = new Set<number>();
for (const tag of ["NetIncomeLoss", "ProfitLoss", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax"])
  for (const back of [1, 2, 3]) for (const row of (await get(`https://data.sec.gov/api/xbrl/frames/us-gaap/${tag}/USD/${ago(back)}.json`))?.data ?? []) ciks.add(row.cik);
console.log(`${ciks.size} companies filed a recent quarter`);
// Foreign companies are missing from the tables above. Every filer gives its number of shares on the cover page.
const quarterly = new Set(ciks);
for (const back of [1, 2, 3, 4, 5]) for (const row of (await get(`https://data.sec.gov/api/xbrl/frames/dei/EntityCommonStockSharesOutstanding/shares/${ago(back)}I.json`))?.data ?? []) ciks.add(row.cik);
console.log(`${ciks.size - quarterly.size} others to look at`);

const done: Record<string, Company | null> = existsSync(progress) ? JSON.parse(readFileSync(progress, "utf8")) : {};

/** Six a second, a few at a time. */
async function each<T>(items: T[], work: (item: T) => Promise<void>, what: string) {
  const running = new Set<Promise<void>>();
  let n = 0;
  for (const item of items) {
    const job = work(item).then(() => {
      if (++n % 500 === 0) {
        writeFileSync(progress, JSON.stringify(done));
        console.log(`${n} of ${items.length} ${what}`);
      }
    }).finally(() => running.delete(job));
    running.add(job);
    if (running.size >= 12) await Promise.race(running);
    await wait(165);
  }
  await Promise.all(running);
  writeFileSync(progress, JSON.stringify(done));
}

const recent = (s: any, form: RegExp) => s?.filings?.recent?.form?.some((x: string, i: number) => form.test(x) && Date.now() - Date.parse(s.filings.recent.filingDate[i]) < 500 * 86_400_000);
const look = (form: RegExp) => async (cik: number) => {
  const s = await get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`);
  done[cik] = s?.tickers?.length && (quarterly.has(cik) || recent(s, form)) ? { cik, tickers: [...new Set<string>(s.tickers.map((t: string) => t.toUpperCase()))], name: s.name } : null;
};
await each([...ciks].filter((c) => !(c in done)), look(/^[24]0-F/), "companies");

// Companies with several kinds of shares, such as Sony and Nu, are in none of the tables. The SEC's search finds them by ticker.
const robinhood = JSON.parse(readFileSync(new URL("../data/robinhood.json", import.meta.url), "utf8")) as { stocks: Record<string, string> };
const known = new Set(Object.values(done).flatMap((c) => c?.tickers.map((t) => t.replaceAll("-", ".")) ?? []));
const missing = Object.entries(robinhood.stocks).filter(([t, type]) => !known.has(t) && type !== "etp" && type !== "cef").map(([t]) => t);
const extra = new Set<number>();
await each(missing, async (ticker) => {
  const found = await get(`https://efts.sec.gov/LATEST/search-index?keysTyped=${encodeURIComponent(ticker.replaceAll(".", "-"))}`);
  for (const h of found?.hits?.hits ?? []) if (h._source?.tickers?.split(", ").includes(ticker.replaceAll(".", "-"))) extra.add(Number(h._id));
}, "tickers on Robinhood");
console.log(`${missing.length} tickers searched, ${extra.size} found at the SEC`);
await each([...extra].filter((c) => !done[c]), look(/^([24]0-F|10-[QK])/), "more companies");
for (const c of extra) ciks.add(c);

const list = [...ciks].map((c) => done[c]).filter((c) => !!c).sort((a, b) => a.cik - b.cik);
writeFileSync(`${file.pathname.replace(/^\/([A-Z]:)/i, "$1").replaceAll("%20", " ")}.tmp`, `[\n${list.map((c) => JSON.stringify(c)).join(",\n")}\n]\n`);
renameSync(new URL("../data/companies.json.tmp", import.meta.url), file);
console.log(`Saved ${list.length} companies with a ticker`);
