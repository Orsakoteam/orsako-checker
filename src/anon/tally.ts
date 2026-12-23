import type { Statement } from "./statement.ts";

export type ReasonBacking = { reasonId: string; holders: number; minUsd: number };

/** A reason with fewer holders than this is withheld, because its total would describe a few people. */
export const MIN_HOLDERS_PER_REASON = 10;

/**
 * Minimum verified dollars behind each reason, for one stock and one closed epoch. Pass only
 * statements that `isValidStatement` accepted, in the order received. A holder who changes
 * its mind counts once, on the last reason it gave.
 *
 * Publish this once, after the epoch closes. A live total shows what each new holder added.
 */
export function tally(statements: Statement[]): { published: ReasonBacking[]; withheldReasons: number } {
  const last = new Map<string, Statement>();
  for (const s of statements) last.set(s.proof.nullifier, s);
  const byReason = new Map<string, ReasonBacking>();
  for (const { claim } of last.values()) {
    const r = byReason.get(claim.reasonId) ?? { reasonId: claim.reasonId, holders: 0, minUsd: 0 };
    r.holders += 1;
    r.minUsd += claim.tier;
    byReason.set(claim.reasonId, r);
  }
  const all = [...byReason.values()];
  const published = all.filter((r) => r.holders >= MIN_HOLDERS_PER_REASON).sort((a, b) => b.minUsd - a.minUsd);
  return { published, withheldReasons: all.length - published.length };
}
