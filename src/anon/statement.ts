import type { Group } from "@semaphore-protocol/group";
import type { Identity } from "@semaphore-protocol/identity";
import { generateProof, verifyProof } from "@semaphore-protocol/proof";
import { encodeAbiParameters, keccak256, stringToHex, type Address } from "viem";
import type { Tier } from "./groups.ts";

/** "I hold at least `tier` of this stock, and my holding rests on this reason." The wallet stays hidden. */
export type Claim = { stockToken: Address; tier: Tier; reasonId: string; epoch: number };
// The package does not export its own proof type in a way NodeNext can read.
type SemaphoreProof = Awaited<ReturnType<typeof generateProof>>;
export type Statement = { claim: Claim; proof: SemaphoreProof };

/** Below this many members a proof narrows the holder down too far, so none is made or accepted. */
export const MIN_GROUP_SIZE = 20;

/** One fixed depth (65,536 members) means one set of proving files for every group. */
const TREE_DEPTH = 16;

/** Same holder, stock and epoch give the same nullifier. The tier is left out so nobody counts in two tiers. */
export const scopeOf = (c: Pick<Claim, "stockToken" | "epoch">) =>
  BigInt(keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [c.stockToken, BigInt(c.epoch)])));

const messageOf = (c: Claim) =>
  BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [keccak256(stringToHex(c.reasonId)), BigInt(c.tier)])));

export async function makeStatement(identity: Identity, group: Group, claim: Claim): Promise<Statement> {
  if (group.size < MIN_GROUP_SIZE) throw new Error(`group has ${group.size} holders, needs ${MIN_GROUP_SIZE}`);
  return { claim, proof: await generateProof(identity, group, messageOf(claim), scopeOf(claim), TREE_DEPTH) };
}

/** `group` must be rebuilt by the verifier from the snapshot, never taken from the sender. */
export async function isValidStatement({ claim, proof }: Statement, group: Group): Promise<boolean> {
  return (
    group.size >= MIN_GROUP_SIZE &&
    BigInt(proof.merkleTreeRoot) === group.root &&
    BigInt(proof.scope) === scopeOf(claim) &&
    BigInt(proof.message) === messageOf(claim) &&
    (await verifyProof(proof))
  );
}
