// Lists what can be traded on Robinhood, from the public lists its own website reads. No account is used.
// Prints JSON, so the caller decides where it is kept. Robinhood does not document these lists and may change them.
type Instrument = { symbol: string; simple_name: string | null; name: string; state: string; tradability: string; type: string; country: string };
type Pair = { asset_currency: { code: string; name: string }; quote_currency: { code: string }; tradability: string; display_only: boolean };

async function all<T>(first: string, most: number): Promise<T[]> {
  const host = new URL(first).host, out: T[] = [];
  let url: string | null = first;
  for (let page = 0; url; page++) {
    if (page >= most || new URL(url).host !== host) throw new Error(`Unexpected page ${page} of ${first}`);
    let body: { next: string | null; results: T[] } | undefined;
    for (let attempt = 0; !body; attempt++) {
      try {
        const res = await fetch(url, { headers: { "User-Agent": "orsako-app/0.1" }, signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`${host} returned ${res.status}`);
        body = (await res.json()) as { next: string | null; results: T[] };
      } catch (e) {
        if (attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, 5_000 * 2 ** attempt));
      }
    }
    out.push(...body.results);
    url = body.next;
    await new Promise((r) => setTimeout(r, 250));
  }
  return out;
}

const instruments = await all<Instrument>("https://api.robinhood.com/instruments/?active_instruments_only=true", 600);
const pairs = await all<Pair>("https://nummus.robinhood.com/currency_pairs/", 50);
const stocks = instruments.filter((i) => i.state === "active" && i.tradability === "tradable" && /^[A-Z][A-Z0-9.]*$/.test(i.symbol));
const crypto = pairs.filter((p) => p.tradability === "tradable" && !p.display_only && p.quote_currency.code === "USD");
// A short answer means something broke, so the old list must stay.
if (stocks.length < 4_000 || crypto.length < 10) throw new Error(`Only ${stocks.length} stocks and ${crypto.length} crypto assets came back`);
console.log(JSON.stringify({
  readOn: new Date().toISOString().slice(0, 10),
  stocks: Object.fromEntries(stocks.map((i) => [i.symbol, i.type] as const).sort(([a], [b]) => (a < b ? -1 : 1))),
  crypto: Object.fromEntries(crypto.map((p) => [p.asset_currency.code, p.asset_currency.name] as const).sort(([a], [b]) => (a < b ? -1 : 1))),
}));
