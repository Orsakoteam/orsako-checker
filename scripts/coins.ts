// Nobody publishes how much money a coin's pools held in the past, so this keeps one reading a day in state/coins.json.
import { addDay, keptCoins, saveCoins } from "../src/coins/kept.ts";
import { readBiggest, readMarket } from "../src/coins/market.ts";
import { readTokens } from "../src/wallet/tokens.ts";

/** Coins with less than this in their biggest pool are not followed. Once followed, a coin stays, also when its pool runs dry. */
const LEAST = 5000;
/** The list allows 300 questions a minute. */
const AT_ONCE = 4, PAUSE = 900;

const day = new Date().toISOString().slice(0, 10), file = keptCoins();
if (file.days[day]) console.log(`already have ${day}`);
else {
  const coins = new Map(readTokens().tokens.filter((t) => t.kind === "coin" && !t.asset).map((t) => [t.address, { symbol: t.symbol, name: t.name }]));
  const rich = await readBiggest([...coins.keys()]), followed = new Set([...Object.keys(file.coins), ...[...coins.keys()].filter((a) => (rich.get(a) ?? 0) >= LEAST)]);
  const list = [...followed], read: Parameters<typeof addDay>[2] = [];
  let failed = 0;
  for (let i = 0; i < list.length; i += AT_ONCE) {
    const next = new Promise((done) => setTimeout(done, PAUSE));
    await Promise.all(list.slice(i, i + AT_ONCE).map(async (address) => {
      try {
        const m = await readMarket(address), coin = coins.get(address) ?? file.coins[address]!;
        read.push({ address, coin, cash: m?.cash ?? 0, ...(m ? { link: m.link } : {}) });
      } catch {
        failed++;
      }
    }));
    await next;
  }
  // A day with many holes would look like pools that ran dry.
  if (failed > list.length / 10) throw new Error(`${failed} of ${list.length} coins did not answer, so this day is not kept`);
  saveCoins(addDay(file, day, read));
  console.log(`kept ${read.length} coins for ${day}, ${failed} did not answer`);
}
