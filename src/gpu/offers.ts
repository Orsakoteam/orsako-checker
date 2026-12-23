import { CatalogError, remember, type Get } from "../catalog/get.ts";
import { PRICES, priceWeeks, readPrice, type AkashPrices, type Kept } from "./akash.ts";
import { GPUS, gpuBy, type Gpu } from "./gpus.ts";

export type Offer = { where: string; perHour: number; available: boolean; detail: string; link: string };
/** Today's offers for one GPU. */
export type Rents = { slug: string; ticker: string; name: string; offers: Offer[] };
const MINUTES = 60_000;

/** Compares today's rent with a limit. It only answers and takes no order. */
export function makeRentCheck(o: { akash: Get; prices: () => Kept }) {
  const akashNow = remember(1, 10 * MINUTES, () => o.akash(PRICES) as Promise<AkashPrices>);
  async function offersFor(gpu: Gpu, count: number): Promise<{ offers: Offer[]; failed: string[] }> {
    const failed: string[] = [];
    const akash = await akashNow("now").catch((e: unknown) => {
      console.error("rent lookup failed: Akash", (e as Error).name);
      return void failed.push("Akash");
    });
    const offers: Offer[] = [];
    const a = akash && readPrice(akash, gpu);
    if (a) offers.push({ where: "Akash", perHour: Number(a.price.toFixed(2)), available: a.free >= count, detail: `${a.free} of ${a.total} free, asking $${a.from.toFixed(2)} to $${a.to.toFixed(2)}`, link: PRICES });
    return { offers, failed };
  }
  /** Every GPU we follow, so that a page can compare without telling us the limit. */
  async function all(): Promise<Rents[]> {
    const list = await Promise.all(GPUS.map(async (g) => ({ slug: g.slug, ticker: g.ticker, name: g.name, offers: (await offersFor(g, 1)).offers })));
    if (list.every((g) => !g.offers.length)) throw new Error("no rent price could be read");
    return list;
  }
  async function check(text: string, maxPerHour: number, count: number, today: string) {
    const gpu = gpuBy(text);
    if (!gpu) throw new CatalogError(`We do not follow "${text.slice(0, 40)}". We follow: ${GPUS.map((g) => g.ticker).join(", ")}.`);
    const { offers, failed } = await offersFor(gpu, count);
    if (!offers.length && failed.length) throw new Error("no rent price could be read");
    const fits = offers.filter((x) => x.available && x.perHour <= maxPerHour), free = offers.find((x) => x.available);
    const money = (n: number) => `$${n.toFixed(2)}`;
    const why = fits[0] ? `${gpu.name} costs ${money(fits[0].perHour)} an hour on ${fits[0].where} now. The limit is ${money(maxPerHour)}.`
      : free ? `The cheapest free ${gpu.name} we found costs ${money(free.perHour)} an hour on ${free.where}. That is above the limit of ${money(maxPerHour)}.`
      : offers[0] ? `We found no free ${gpu.name} now.` : `Akash does not list ${gpu.name} now.`;
    // The same 13 weeks that reasons are judged by, so an agent can see whether today is dear or cheap.
    const weeks = priceWeeks(o.prices(), gpu.slug, today).slice(-13), usual = weeks.length >= 8 ? weeks.reduce((sum, w) => sum + w.usd, 0) / weeks.length : undefined;
    return {
      gpu: gpu.name, withinLimit: fits.length > 0, why, maxPerHour, gpus: count,
      ...(fits[0] ? { totalPerHour: Number((fits[0].perHour * count).toFixed(2)) } : {}),
      offers, ...(usual ? { usualOnAkash: Number(usual.toFixed(2)) } : {}),
      ...(failed.length ? { notRead: failed } : {}),
    };
  }
  return { check, all };
}
