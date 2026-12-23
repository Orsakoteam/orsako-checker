import type { Address } from "viem";

export type ValuedAttachment = { wallet: Address; reasonId: string; stock: string; usd: number; signedAt: number };

export type ReasonTotal = { reasonId: string; usd: number; wallets: number; rawUsd: number; rawWallets: number };

export const MIN_POSITION_USD = 1_000;

/**
 * Dollars resting on each reason. A wallet backs one reason per stock, the latest it signed,
 * so a holding is never counted twice. Positions under the minimum appear only in the raw
 * columns, because dust wallets are the cheapest way to fake support.
 */
export function openInterest(list: ValuedAttachment[], minUsd = MIN_POSITION_USD): ReasonTotal[] {
  const latest = new Map<string, ValuedAttachment>();
  for (const a of list) {
    const key = `${a.wallet.toLowerCase()}|${a.stock.toLowerCase()}`;
    const seen = latest.get(key);
    if (!seen || a.signedAt > seen.signedAt) latest.set(key, a);
  }
  const totals = new Map<string, ReasonTotal>();
  for (const a of latest.values()) {
    const t = totals.get(a.reasonId) ?? { reasonId: a.reasonId, usd: 0, wallets: 0, rawUsd: 0, rawWallets: 0 };
    t.rawUsd += a.usd;
    t.rawWallets += 1;
    if (a.usd >= minUsd) {
      t.usd += a.usd;
      t.wallets += 1;
    }
    totals.set(a.reasonId, t);
  }
  return [...totals.values()].sort((x, y) => y.usd - x.usd);
}
