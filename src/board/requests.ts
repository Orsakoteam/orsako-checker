import { timingSafeEqual } from "node:crypto";
import { formatUnits } from "viem";
import { z } from "zod";
import { sourceId } from "../reasons/fetch.ts";
import { judge } from "../reasons/judge.ts";
import type { Evidence, Period } from "../reasons/types.ts";
import type { Payment } from "../token/payment.ts";
import { looksWrong } from "./plan.ts";

/**
 * "Put an asset on the public board", paid in $ORS. A visitor pays for the record and never for the result:
 * the numbers come from the same public sources as all others, and nothing here can change a status.
 *
 * The key that can add a source is not on the server. A paid request waits until the owner runs
 * `npm run board:requests` on their own computer. From then on the daily job keeps its numbers up to date.
 */
export type Request = {
  id: string; secret: string; stage: "waiting" | "paid" | "refund"; key: string; name: string; ticker: string | null; evidence: Evidence;
  /** The exact amount in the smallest unit. Different for every request. */
  wei: string; made: number; tx?: string; payer?: string; paid?: number; why?: string;
};
export class RequestError extends Error {}
/** The newest number the board holds for an asset. */
export type OnBoard = { end: string; usd: number; growthPct?: number };
export type RequestOptions = {
  token: string; payTo: string;
  /** While closed nobody can ask for a new asset. Requests made before stay visible and can still be paid. */
  open: boolean;
  /** Whole $ORS. A fixed number, so no market price can be pushed to pay less. */
  price: number;
  payment: (tx: string, token: { address: string; amount: bigint }) => Promise<Payment | undefined>;
  /** The revenue of an asset. Its errors are for the visitor. */
  numbers: (asset: string) => Promise<{ key: string; ticker: string | null; evidence: Evidence; periods: Period[] }>;
  /** All sources on the board now, by key. A new one has no number until the daily job ran. */
  onBoard: () => Promise<ReadonlyMap<string, OnBoard | undefined>>;
  load: () => Request[]; save: (all: Request[]) => void;
  random: (bytes: number) => string; now?: () => number;
};

const DAY = 86_400_000;
const LEAST_PERIODS = 6;

export function makeRequests(o: RequestOptions) {
  const now = o.now ?? Date.now, all = new Map(o.load().map((r) => [r.id, r])), busy = new Set<string>();
  const save = () => o.save([...all.values()]);
  const taken = (key: string, but?: string) => [...all.values()].some((r) => r.key === key && r.stage === "paid" && r.id !== but);

  function find(id: string, secret: string): Request {
    const r = all.get(id), given = Buffer.from(secret), right = Buffer.from(r?.secret ?? "");
    if (!r || given.length !== right.length || !timingSafeEqual(given, right)) throw new RequestError("We do not know this request.");
    return r;
  }
  async function look(r: Request) {
    return {
      id: r.id, name: r.name, ticker: r.ticker, measure: r.evidence.measure,
      stage: r.stage === "paid" && (await o.onBoard()).has(r.key) ? "done" as const : r.stage,
      ...(r.stage === "waiting" ? { payTo: o.payTo, token: o.token, wei: r.wei, amount: formatUnits(BigInt(r.wei), 18) } : {}),
      ...(r.why ? { why: r.why } : {}),
    };
  }

  return {
    /** What everyone may see: the price, and the assets that got on the board this way. Never who paid. */
    async offer() {
      const paid = [...all.values()].filter((r) => r.stage === "paid").sort((a, b) => b.paid! - a.paid!).slice(0, 60);
      const board = paid.length ? await o.onBoard().catch((e: unknown) => void console.error("board not read:", (e as Error).message.slice(0, 100))) : undefined;
      const added = paid.flatMap((r) => {
        const newest = board?.get(r.key);
        return newest ? [{ name: r.name, ticker: r.ticker, measure: r.evidence.measure, against: r.evidence.source === "sec" ? "a year earlier" : "the three months before", ...newest }] : [];
      });
      return { open: o.open, price: o.price, added };
    },

    /** Everything that could go wrong is checked here, before anyone pays. */
    async quote(asset: string) {
      if (!o.open) throw new RequestError("New requests are closed right now.");
      const { key, ticker, evidence, periods } = await o.numbers(asset), name = evidence.name;
      const today = new Date(now()).toISOString().slice(0, 10), known = periods.filter((p) => p.knownOn <= today);
      // The board and its daily job read these two only.
      if (!(evidence.source === "llama" || (evidence.source === "sec" && !evidence.every && !evidence.currency)))
        throw new RequestError(`${name} does not publish quarterly numbers in dollars, so the board cannot hold it.`);
      if ((await o.onBoard()).has(key)) throw new RequestError(`${name} is on the board already. You do not have to pay for it.`);
      if (taken(key)) throw new RequestError(`Someone has paid for ${name} already. It will be on the board soon.`);
      if (known.length < LEAST_PERIODS) throw new RequestError(`${name} has too little history: ${known.length} of the ${LEAST_PERIODS} periods we need.`);
      const probe = { id: "probe", asset: "", statement: "", evidence, test: { metric: "growthPct" as const, above: 0 }, failuresToKill: 99, registeredOn: today, expiresOn: "9999-12-31" };
      if (judge(probe, known, today).status === "UNKNOWN") throw new RequestError(`The numbers of ${name} are too old or incomplete right now.`);
      if (known.slice(-LEAST_PERIODS + 1).some((p, i) => looksWrong(p.usd, known.at(-LEAST_PERIODS + i)!.usd)))
        throw new RequestError(`The numbers of ${name} jump so much that a person has to look first. Write to us on X.`);

      for (const r of all.values()) if (r.stage === "waiting" && now() - r.made > 7 * DAY) all.delete(r.id);
      const used = new Set([...all.values()].map((r) => r.wei));
      let wei: string;
      // The tail tells requests apart. It always ends in 1, and amounts for renting never do, so one payment cannot pay for both.
      do wei = String(BigInt(o.price) * 10n ** 18n + BigInt(1 + (Number.parseInt(o.random(4), 16) % 999_999)) * 10n ** 6n + 1n); while (used.has(wei));
      const r: Request = { id: o.random(8), secret: o.random(24), stage: "waiting", key, name, ticker, evidence, wei, made: now() };
      all.set(r.id, r);
      save();
      const last = known.at(-1)!;
      return { ...(await look(r)), secret: r.secret, newest: { end: last.end, usd: last.usd, proofUrl: last.proofUrl } };
    },

    async pay(id: string, secret: string, tx: string) {
      const r = find(id, secret), hash = tx.toLowerCase();
      if (r.stage !== "waiting") return look(r);
      if (!/^0x[0-9a-f]{64}$/.test(hash)) throw new RequestError("That is not a transaction hash.");
      const spent = () => [...all.values()].some((x) => x.tx === hash);
      if (spent()) throw new RequestError("This payment is already used.");
      if (busy.has(r.id)) return { ...(await look(r)), pending: true };
      busy.add(r.id);
      try {
        const p = await o.payment(hash, { address: o.token, amount: BigInt(r.wei) });
        if (!p) return { ...(await look(r)), pending: true };
        if (!p.ok) throw new RequestError("This payment failed on the chain. No money was taken.");
        if (p.to?.toLowerCase() !== o.payTo.toLowerCase()) throw new RequestError("This payment did not reach our address.");
        if (p.value !== BigInt(r.wei)) throw new RequestError("This payment has another amount than this request.");
        if (p.at < r.made - 120_000) throw new RequestError("This payment is older than the request.");
        if (spent()) throw new RequestError("This payment is already used.");
        // Two people can pay for the same asset at the same time. The second one gets their $ORS back.
        const late = taken(r.key, r.id);
        Object.assign(r, { tx: hash, payer: p.from, paid: now(), stage: late ? "refund" : "paid" }, late ? { why: `Someone else paid for ${r.name} a moment earlier. We send your $ORS back.` } : {});
        all.set(r.id, r);
        save();
        console.log(late ? `board ${r.id}: WE OWE ${formatUnits(BigInt(r.wei), 18)} $ORS to ${r.payer}` : `board ${r.id}: paid for ${r.key}`);
        return look(r);
      } finally {
        busy.delete(r.id);
      }
    },
    look: async (id: string, secret: string) => look(find(id, secret)),
  };
}
export type Requests = ReturnType<typeof makeRequests>;

// The list comes from the server, and the owner's key adds what is in it. So it is read like any other input from outside.
const label = z.string().min(1).max(120).regex(/^[^\p{Cc}]+$/u);
const Hash = z.string().trim().toLowerCase().regex(/^0x[0-9a-f]{64}$/);
const Amount = z.string().regex(/^\d{1,40}$/);
const Back = z.object({ tx: Hash, wei: Amount });
const Paid = z.object({
  key: z.string(),
  wei: Amount, tx: Hash,
  evidence: z.discriminatedUnion("source", [
    z.object({ source: z.literal("llama"), slug: z.string().regex(/^[\w.()[\]-]{1,100}$/), name: label, measure: label }).strict(),
    z.object({ source: z.literal("sec"), cik: z.number().int().positive(), tag: z.string().regex(/^\w{1,200}$/), name: label, measure: label }).strict(),
  ]),
}).refine((r) => r.key === sourceId(r.evidence), "The key does not belong to this source.");
export type PaidRequest = z.infer<typeof Paid>;

/** The paid requests in the list, one for each asset, how many of them do not look like ours, and the payments we send back. */
export function paidFor(list: readonly { stage: string; tx?: unknown; wei?: unknown }[]): { good: PaidRequest[]; bad: number; refunds: z.infer<typeof Back>[] } {
  const read = list.filter((r) => r.stage === "paid").map((r) => Paid.safeParse(r)), good = new Map<string, PaidRequest>();
  for (const r of read) if (r.success && !good.has(r.data.key)) good.set(r.data.key, r.data);
  const back = list.filter((r) => r.stage === "refund").map((r) => Back.safeParse(r)), refunds = back.flatMap((r) => (r.success ? [r.data] : []));
  return { good: [...good.values()], bad: read.length - good.size + back.length - refunds.length, refunds };
}

async function arrived(tx: string, wei: bigint, o: Pick<RequestOptions, "token" | "payTo" | "payment">): Promise<Payment> {
  // The tail of every amount for the board. Rent never has it, so rent can neither pay for an asset nor go back from here.
  if (wei % 10n ** 6n !== 1n) throw new Error("the amount is not one we ask for");
  const p = await o.payment(tx, { address: o.token, amount: wei });
  if (!p?.ok || p.to?.toLowerCase() !== o.payTo.toLowerCase() || p.value !== wei) throw new Error("the payment is not on the chain");
  return p;
}

/** Who gets how much back. Both come from the chain, because the list on the server could name anyone. */
export async function confirmRefund(r: { tx: string; wei: string }, o: Pick<RequestOptions, "token" | "payTo" | "payment"> & { used: ReadonlyMap<string, string> }): Promise<{ to: string; amount: string }> {
  const asset = o.used.get(r.tx);
  if (asset && asset !== SENT_BACK) throw new Error(`this payment already paid for ${asset}`);
  const p = await arrived(r.tx, BigInt(r.wei), o);
  return { to: p.from, amount: formatUnits(p.value, 18) };
}
/** What the owner's own list says about a payment that goes back. */
export const SENT_BACK = "sent back";

/**
 * Before the owner's key adds a source: the payment is looked up on the chain again, and the source is taken from our own
 * catalog. A changed list on the server can then neither add an asset for free nor put a wrong name or number on the board.
 */
export async function confirmPaid(r: PaidRequest, o: Pick<RequestOptions, "token" | "payTo" | "price" | "payment" | "numbers"> & { used: ReadonlyMap<string, string> }): Promise<Evidence> {
  // The same asset may try again, for when sending failed the first time.
  if ((o.used.get(r.tx) ?? r.key) !== r.key) throw new Error("this payment was sent back or belongs to another asset");
  const wei = BigInt(r.wei);
  if (wei < BigInt(o.price) * 10n ** 18n) throw new Error("the amount is not one we ask for");
  await arrived(r.tx, wei, o);
  // The exact id, because two assets can share a ticker.
  const own = await o.numbers(r.evidence.source === "llama" ? `crypto:${r.evidence.slug}` : `stock:${r.evidence.cik}`);
  if (own.key !== r.key) throw new Error(`our own catalog says ${own.key}`);
  return own.evidence;
}
