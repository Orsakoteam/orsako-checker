import { Group } from "@semaphore-protocol/group";
import type { Address } from "viem";

/** Minimum holding in USD. A holder belongs to every tier it reaches, which keeps the lower tiers large. */
export const TIERS_USD = [1_000, 10_000, 100_000] as const;
export type Tier = (typeof TIERS_USD)[number];

/** A registered wallet and what it held at the snapshot block. All of it is public chain data. */
export type SnapshotEntry = { wallet: Address; commitment: bigint; signedAt: number; usd: number };

/**
 * The members of one tier. Anyone holding the same snapshot rebuilds the same root, so the
 * publisher of the root does not have to be trusted.
 *
 * One commitment per wallet (the latest signed) and one wallet per commitment (the one
 * holding the most, so a stranger who claims a known commitment with an empty wallet and a
 * backdated signature cannot push its owner out). Every balance is read at a single block, so tokens moved to a second wallet
 * count once.
 */
export function tierGroup(entries: SnapshotEntry[], tier: Tier): Group {
  const latest = new Map<string, SnapshotEntry>();
  for (const e of entries) {
    const seen = latest.get(e.wallet.toLowerCase());
    if (!seen || e.signedAt > seen.signedAt) latest.set(e.wallet.toLowerCase(), e);
  }
  const owner = new Map<bigint, SnapshotEntry>();
  for (const e of latest.values()) {
    const seen = owner.get(e.commitment);
    const wins = !seen || e.usd > seen.usd || (e.usd === seen.usd && e.wallet.toLowerCase() < seen.wallet.toLowerCase());
    if (wins) owner.set(e.commitment, e);
  }
  const members = [...owner.values()]
    .filter((e) => e.usd >= tier)
    .map((e) => e.commitment)
    .sort((a, b) => (a < b ? -1 : 1));
  return new Group(members);
}
